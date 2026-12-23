/**
 * Comprehensive Test Suite for Z80 Assembler Grammar Specification
 * Tests every feature defined in the EBNF grammar (lines 4-75 in assembler.js)
 */

// Import the assembler (adjust path if needed) - only in Node.js environment

class Z80AssemblerTestClass extends TestFramework {
  constructor(sinks) {
    super("Z80 Assembler", sinks);
    // In browser environment, Z80Assembler is passed as parameter or available globally
    this.assembler = null;
  }

  // Helper method to extract all machine code bytes from instructionDetails
  getMachineCodeFromInstructions(instructionDetails) {
    return instructionDetails.flatMap((instruction) => instruction.opcodes);
  }

  formatAssemblyErrors(result) {
    return result.errors.map((e) => e.message).join(", ");
  }

  // Assert that the source assembles; returns the result for further checks
  assertAssembles(code, testName) {
    const result = this.assembler.assemble(code);
    const details = result.success ? "" : this.formatAssemblyErrors(result);
    this.assert(result.success, testName, details);
    return result;
  }

  // Each expectation is [source line index, start address, test name]
  assertLineAddresses(result, expectations) {
    for (const [lineIndex, address, testName] of expectations) {
      this.assert(result.instructionDetails[lineIndex].startAddress === address, testName);
    }
  }

  assertAssemblySuccess(code, expectedBytes) {
    const result = this.assembler.assemble(code);
    if (result.success) {
      const actualBytes = this.getMachineCodeFromInstructions(
        result.instructionDetails
      );
      this.assert(
        this.arraysEqual(actualBytes, expectedBytes),
        code,
        `Expected bytes: [${expectedBytes}], got: [${actualBytes}]`
      );
    } else {
      this.assert(
        false,
        code,
        `Assembly failed: ${this.formatAssemblyErrors(result)}`
      );
    }
    return result;
  }

  assertAssemblyError(code, expectedErrorPattern) {
    const result = this.assembler.assemble(code);
    if (!result.success) {
      const errorMessages = result.errors.map((e) => e.message).join(" ");
      const hasExpectedError = errorMessages.includes(expectedErrorPattern);
      this.assert(
        hasExpectedError,
        code,
        `Expected error pattern "${expectedErrorPattern}" not found in: ${errorMessages}`
      );
    } else {
      this.assert(
        false,
        code,
        `Expected assembly to fail because of '${expectedErrorPattern}' but it succeeded.`
      );
    }
    return result;
  }

  arraysEqual(a, b) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((val, i) => val === b[i])
    );
  }

  runAllTests() {
    // Always create a fresh assembler instance
    this.assembler = new Z80Assembler();
    this.testLineParsingAndComments();
    this.testLabelsAndConstants();
    this.testDirectives();
    this.testInstructions();
    this.testRegistersAndMemoryReferences();
    this.testExpressionEvaluation();
    this.testNumberFormats();
    this.testStringAndCharacterLiterals();
    this.testFunctionCalls();
    this.testErrorHandling();
    this.testComplexPrograms();
    this.testComprehensiveInstructions();
    this.testCaseInsensitivity();
    this.testLineAddresses();
    this.testBranchRange();
    this.testMultipleOrg();
    this.testMemoryBoundsAndCompleteParsing();
    this.testPublishedEncodings();
    this.testIndexedAndRestartErrors();

    return this.completeTests();
  }

  // The expected bytes come from a published Z80 opcode reference, not from this assembler, so
  // they also catch a mistake in the formulas that generate the instruction set.
  // Assembled as one program because these tests run in the page at boot.
  testPublishedEncodings() {
    const encodings = `
      INC IX=DD23 | INC IY=FD23 | INC (IX+5)=DD3405 | INC (IY+5)=FD3405 | DEC IX=DD2B | DEC IY=FD2B
      DEC (IX+5)=DD3505 | DEC (IY+5)=FD3505 | LD A,A=7F | LD SP,IX=DDF9 | LD SP,IY=FDF9 | LD SP,HL=F9
      LD I,A=ED47 | LD R,A=ED4F | LD A,I=ED57 | LD A,R=ED5F | LD B,(IX+5)=DD4605 | LD B,(IY+5)=FD4605
      LD (IX+5),B=DD7005 | LD (IY+5),B=FD7005 | LD C,(IX+5)=DD4E05 | LD C,(IY+5)=FD4E05 | LD (IX+5),C=DD7105
      LD (IY+5),C=FD7105 | LD D,(IX+5)=DD5605 | LD D,(IY+5)=FD5605 | LD (IX+5),D=DD7205 | LD (IY+5),D=FD7205
      LD E,(IX+5)=DD5E05 | LD E,(IY+5)=FD5E05 | LD (IX+5),E=DD7305 | LD (IY+5),E=FD7305 | LD H,(IX+5)=DD6605
      LD H,(IY+5)=FD6605 | LD (IX+5),H=DD7405 | LD (IY+5),H=FD7405 | LD L,(IX+5)=DD6E05 | LD L,(IY+5)=FD6E05
      LD (IX+5),L=DD7505 | LD (IY+5),L=FD7505 | LD A,(IX+5)=DD7E05 | LD A,(IY+5)=FD7E05 | LD (IX+5),A=DD7705
      LD (IY+5),A=FD7705 | LD (IX+5),9=DD360509 | LD (IY+5),9=FD360509 | LD (1234H),BC=ED433412
      LD BC,(1234H)=ED4B3412 | LD (1234H),DE=ED533412 | LD DE,(1234H)=ED5B3412 | LD (1234H),SP=ED733412
      LD SP,(1234H)=ED7B3412 | LD IX,1234H=DD213412 | LD (1234H),IX=DD223412 | LD IX,(1234H)=DD2A3412
      LD IY,1234H=FD213412 | LD (1234H),IY=FD223412 | LD IY,(1234H)=FD2A3412 | IN B,(C)=ED40 | IN C,(C)=ED48
      IN D,(C)=ED50 | IN E,(C)=ED58 | IN H,(C)=ED60 | IN L,(C)=ED68 | IN A,(C)=ED78 | OUT (C),B=ED41
      OUT (C),C=ED49 | OUT (C),D=ED51 | OUT (C),E=ED59 | OUT (C),H=ED61 | OUT (C),L=ED69 | OUT (C),A=ED79
      ADD IX,BC=DD09 | ADD IX,DE=DD19 | ADD IX,IX=DD29 | ADD IX,SP=DD39 | ADD IY,BC=FD09 | ADD IY,DE=FD19
      ADD IY,IY=FD29 | ADD IY,SP=FD39 | ADD A,(IX+5)=DD8605 | ADD A,(IY+5)=FD8605 | SBC HL,BC=ED42
      SBC HL,DE=ED52 | SBC HL,HL=ED62 | SBC HL,SP=ED72 | SBC A,(IX+5)=DD9E05 | SBC A,(IY+5)=FD9E05
      ADC HL,BC=ED4A | ADC HL,DE=ED5A | ADC HL,HL=ED6A | ADC HL,SP=ED7A | ADC A,B=88 | ADC A,C=89 | ADC A,D=8A
      ADC A,E=8B | ADC A,L=8D | ADC A,(HL)=8E | ADC A,A=8F | ADC A,(IX+5)=DD8E05 | ADC A,(IY+5)=FD8E05
      POP IX=DDE1 | POP IY=FDE1 | EX (SP),IX=DDE3 | EX (SP),IY=FDE3 | PUSH IX=DDE5 | PUSH IY=FDE5
      JP (IX)=DDE9 | JP (IY)=FDE9 | JP PO,1234H=E23412 | JP PE,1234H=EA3412 | JP P,1234H=F23412
      JP M,1234H=FA3412 | RET PO=E0 | RET PE=E8 | RET P=F0 | RET M=F8 | CALL PO,1234H=E43412
      CALL PE,1234H=EC3412 | CALL P,1234H=F43412 | CALL M,1234H=FC3412 | SUB (IX+5)=DD9605 | SUB (IY+5)=FD9605
      AND (IX+5)=DDA605 | AND (IY+5)=FDA605 | XOR (IX+5)=DDAE05 | XOR (IY+5)=FDAE05 | OR (IX+5)=DDB605
      OR (IY+5)=FDB605 | CP (IX+5)=DDBE05 | CP (IY+5)=FDBE05 | RLC (IX+5)=DDCB0506 | RLC (IY+5)=FDCB0506
      RRC (IX+5)=DDCB050E | RRC (IY+5)=FDCB050E | RL (IX+5)=DDCB0516 | RL (IY+5)=FDCB0516 | RR (IX+5)=DDCB051E
      RR (IY+5)=FDCB051E | SLA (IX+5)=DDCB0526 | SLA (IY+5)=FDCB0526 | SRA (IX+5)=DDCB052E
      SRA (IY+5)=FDCB052E | SRL (IX+5)=DDCB053E | SRL (IY+5)=FDCB053E | BIT 0,B=CB40 | BIT 0,C=CB41
      BIT 0,D=CB42 | BIT 0,E=CB43 | BIT 0,H=CB44 | BIT 0,L=CB45 | BIT 0,(HL)=CB46 | BIT 1,B=CB48
      BIT 1,C=CB49 | BIT 1,D=CB4A | BIT 1,E=CB4B | BIT 1,H=CB4C | BIT 1,L=CB4D | BIT 1,(HL)=CB4E
      BIT 2,B=CB50 | BIT 2,C=CB51 | BIT 2,D=CB52 | BIT 2,E=CB53 | BIT 2,H=CB54 | BIT 2,L=CB55
      BIT 2,(HL)=CB56 | BIT 3,B=CB58 | BIT 3,C=CB59 | BIT 3,D=CB5A | BIT 3,E=CB5B | BIT 3,H=CB5C
      BIT 3,L=CB5D | BIT 3,(HL)=CB5E | BIT 4,B=CB60 | BIT 4,C=CB61 | BIT 4,D=CB62 | BIT 4,E=CB63
      BIT 4,H=CB64 | BIT 4,L=CB65 | BIT 4,(HL)=CB66 | BIT 5,B=CB68 | BIT 5,C=CB69 | BIT 5,D=CB6A
      BIT 5,E=CB6B | BIT 5,H=CB6C | BIT 5,L=CB6D | BIT 5,(HL)=CB6E | BIT 6,B=CB70 | BIT 6,C=CB71
      BIT 6,D=CB72 | BIT 6,E=CB73 | BIT 6,H=CB74 | BIT 6,L=CB75 | BIT 6,(HL)=CB76 | BIT 7,C=CB79
      BIT 7,H=CB7C | BIT 7,L=CB7D | BIT 0,(IX+5)=DDCB0546 | BIT 0,(IY+5)=FDCB0546 | BIT 1,(IX+5)=DDCB054E
      BIT 1,(IY+5)=FDCB054E | BIT 2,(IX+5)=DDCB0556 | BIT 2,(IY+5)=FDCB0556 | BIT 3,(IX+5)=DDCB055E
      BIT 3,(IY+5)=FDCB055E | BIT 4,(IX+5)=DDCB0566 | BIT 4,(IY+5)=FDCB0566 | BIT 5,(IX+5)=DDCB056E
      BIT 5,(IY+5)=FDCB056E | BIT 6,(IX+5)=DDCB0576 | BIT 6,(IY+5)=FDCB0576 | BIT 7,(IX+5)=DDCB057E
      BIT 7,(IY+5)=FDCB057E | RES 2,B=CB90 | RES 2,C=CB91 | RES 2,D=CB92 | RES 2,E=CB93 | RES 2,H=CB94
      RES 2,L=CB95 | RES 2,(HL)=CB96 | RES 2,A=CB97 | RES 3,B=CB98 | RES 3,C=CB99 | RES 3,D=CB9A
      RES 3,E=CB9B | RES 3,H=CB9C | RES 3,L=CB9D | RES 3,(HL)=CB9E | RES 3,A=CB9F | RES 4,B=CBA0
      RES 4,C=CBA1 | RES 4,D=CBA2 | RES 4,E=CBA3 | RES 4,H=CBA4 | RES 4,L=CBA5 | RES 4,(HL)=CBA6
      RES 4,A=CBA7 | RES 5,B=CBA8 | RES 5,C=CBA9 | RES 5,D=CBAA | RES 5,E=CBAB | RES 5,H=CBAC | RES 5,L=CBAD
      RES 5,(HL)=CBAE | RES 5,A=CBAF | RES 6,B=CBB0 | RES 6,C=CBB1 | RES 6,D=CBB2 | RES 6,E=CBB3
      RES 6,H=CBB4 | RES 6,L=CBB5 | RES 6,(HL)=CBB6 | RES 6,A=CBB7 | RES 0,(IX+5)=DDCB0586
      RES 0,(IY+5)=FDCB0586 | RES 1,(IX+5)=DDCB058E | RES 1,(IY+5)=FDCB058E | RES 2,(IX+5)=DDCB0596
      RES 2,(IY+5)=FDCB0596 | RES 3,(IX+5)=DDCB059E | RES 3,(IY+5)=FDCB059E | RES 4,(IX+5)=DDCB05A6
      RES 4,(IY+5)=FDCB05A6 | RES 5,(IX+5)=DDCB05AE | RES 5,(IY+5)=FDCB05AE | RES 6,(IX+5)=DDCB05B6
      RES 6,(IY+5)=FDCB05B6 | RES 7,(IX+5)=DDCB05BE | RES 7,(IY+5)=FDCB05BE | SET 2,B=CBD0 | SET 2,C=CBD1
      SET 2,D=CBD2 | SET 2,E=CBD3 | SET 2,H=CBD4 | SET 2,L=CBD5 | SET 2,(HL)=CBD6 | SET 2,A=CBD7
      SET 3,B=CBD8 | SET 3,C=CBD9 | SET 3,D=CBDA | SET 3,E=CBDB | SET 3,H=CBDC | SET 3,L=CBDD
      SET 3,(HL)=CBDE | SET 3,A=CBDF | SET 4,B=CBE0 | SET 4,C=CBE1 | SET 4,D=CBE2 | SET 4,E=CBE3
      SET 4,H=CBE4 | SET 4,L=CBE5 | SET 4,(HL)=CBE6 | SET 4,A=CBE7 | SET 5,B=CBE8 | SET 5,C=CBE9
      SET 5,D=CBEA | SET 5,E=CBEB | SET 5,H=CBEC | SET 5,L=CBED | SET 5,(HL)=CBEE | SET 5,A=CBEF
      SET 6,B=CBF0 | SET 6,C=CBF1 | SET 6,D=CBF2 | SET 6,E=CBF3 | SET 6,H=CBF4 | SET 6,L=CBF5
      SET 6,(HL)=CBF6 | SET 6,A=CBF7 | SET 0,(IX+5)=DDCB05C6 | SET 0,(IY+5)=FDCB05C6 | SET 1,(IX+5)=DDCB05CE
      SET 1,(IY+5)=FDCB05CE | SET 2,(IX+5)=DDCB05D6 | SET 2,(IY+5)=FDCB05D6 | SET 3,(IX+5)=DDCB05DE
      SET 3,(IY+5)=FDCB05DE | SET 4,(IX+5)=DDCB05E6 | SET 4,(IY+5)=FDCB05E6 | SET 5,(IX+5)=DDCB05EE
      SET 5,(IY+5)=FDCB05EE | SET 6,(IX+5)=DDCB05F6 | SET 6,(IY+5)=FDCB05F6 | SET 7,(IX+5)=DDCB05FE
      SET 7,(IY+5)=FDCB05FE | RST 0=C7 | RST 8=CF | RST 10H=D7 | RST 18H=DF | RST 20H=E7 | RST 28H=EF
      RST 30H=F7 | RST 38H=FF | RETN=ED45 | RETI=ED4D | DI=F3 | EI=FB | IM 0=ED46 | IM 1=ED56 | IM 2=ED5E
      DAA=27 | RRD=ED67 | RLD=ED6F | LDI=EDA0 | CPI=EDA1 | INI=EDA2 | OUTI=EDA3 | LDD=EDA8 | CPD=EDA9
      IND=EDAA | OUTD=EDAB | INIR=EDB2 | OTIR=EDB3 | LDDR=EDB8 | CPDR=EDB9 | INDR=EDBA | OTDR=EDBB
    `.trim().split(/\s*[|\n]\s*/).map((entry) => entry.split("="));
    const result = this.assertAssembles(
      encodings.map(([source]) => source).join("\n"), "Published encodings assemble");
    encodings.forEach(([source, expectedHex], lineIndex) => {
      const opcodes = result.instructionDetails?.[lineIndex]?.opcodes ?? [];
      const actualHex = opcodes.map(formatHex2).join("");
      this.assert(actualHex === expectedHex, source, `Expected ${expectedHex}, got ${actualHex}`);
    });
  }

  testIndexedAndRestartErrors() {
    this.assertAssemblySuccess("LD A,(IX+127)", [0xdd, 0x7e, 0x7f]);
    this.assertAssemblySuccess("LD A,(IY-128)", [0xfd, 0x7e, 0x80]);
    this.assertAssemblyError("LD A,(IX+128)", "displacement");
    this.assertAssemblyError("LD A,(IY-129)", "displacement");
    this.assertAssemblyError("RST 9", "RST");
    this.assertAssemblyError("RST 64", "RST");
    this.assertAssemblyError("BIT 8,A", "Invalid operand");
    this.assertAssemblyError("ADD IX,HL", "Invalid operand");
    for (const name of ["I", "R", "IX", "IY"]) {
      this.assertAssemblyError(`${name} EQU 5`, "register name");
    }
  }

  testMemoryBoundsAndCompleteParsing() {
    for (const code of [
      'ORG -1\nDB 42', 'ORG 65536\nLD A,42', 'ORG 65535\nLD A,42',
      'ORG 65535\nDEFW 1', 'ORG 65535\nDEFS 2', 'DEFS -1', 'DEFS 65537',
      'DEFS 1000000000', 'ORG 65535\nDB 1\nDB 2', 'LD A,(65536)', 'LD (-1),A',
      'LD HL,(65536)', 'DB 256', 'DB -129', 'DEFW 65536', 'DEFW -32769', 'DEFS 2,256',
    ]) this.assertAssemblyError(code, 'out of range');

    this.assertAssemblyError('ORG ' + '9'.repeat(310) + '\nNOP', 'Invalid number');
    this.assertAssemblyError('ORG 9007199254740991*9007199254740991\nNOP', 'safe integer');
    for (const code of ['LD A,12garbage', 'LD A,123abc', 'LD A,0b101', 'DB 12Hgarbage']) {
      this.assertAssemblyError(code, 'Invalid number');
    }
    for (const code of ['DB "ABC" junk', 'DB "A" "B"', 'label: 123']) {
      this.assertAssemblyError(code, 'Unexpected character');
    }
    for (const code of ['DB 1,', 'DB ,1', 'DB 1,,2', 'DB 1, ; comment']) {
      this.assertAssemblyError(code, 'Missing operand');
    }
    for (const code of ['ORG', 'ORG 0,100', 'DB', 'DEFW', 'DEFS', 'DEFS 1,2,3', 'END 0,1']) {
      this.assertAssemblyError(code, 'Invalid operand count');
    }
    this.assertAssemblyError('END 12garbage', 'Invalid number');
    this.assertAssemblyError('DB "unterminated', 'Unterminated string literal');
    this.assertAssemblyError("LD A,'\\'' ; apostrophe", "not in the ZX81 character set");
    this.assertAssemblyError("DB '\\'',2 ; apostrophe then comma", "not in the ZX81 character set");
    this.assertAssemblySuccess("EX AF,AF' ; shadow register", [0x08]);
    this.assertAssemblySuccess('DB "a; b, \\"quoted\\"",42 ; comment', ZX81.encode('a; b, "quoted"').concat(42));
    this.assertAssemblySuccess('DB -128,255\nDEFW -32768,65535\nDEFS 1,-1', [128,255,0,128,255,255,255]);
    this.assertAssemblySuccess('start: NOP\nEND start\nINVALID', [0]);
    this.assertAssemblySuccess('start: JR start\nORG 100\nHALT', [0x18,0xfe,0x76]);

    for (const source of ['ORG 65535\nDB 42', 'ORG 65534\nDEFW 10794', 'DEFS 65536,42\nEND']) {
      const result = this.assertAssembles(source, 'Last RAM byte can be populated: ' + source);
      if (!result.success) continue;
      const memory = new Uint8Array(65536);
      Z80Assembler.loadOpcodesIntoMemory(memory, result.instructionDetails);
      this.assert(memory[65535] === 42, 'Last RAM byte is actually loaded');
    }
    const memory = new Uint8Array(65536);
    let rejected = false;
    try {
      Z80Assembler.loadOpcodesIntoMemory(memory, [
        { startAddress: 0, opcodes: [42] }, { startAddress: 65535, opcodes: [1,2] },
      ]);
    } catch (error) { rejected = error.message.includes('out of range'); }
    this.assert(rejected && memory[0] === 0, 'Invalid loading fails before any RAM is changed');
  }

  // Test 13: Line addresses functionality
  testLineAddresses() {
    this.sinks.log("\nTesting Instruction Details");

    // Test that assembler returns instruction details with addresses
    const simpleProgram =
      `; Comment
      NOP
      LD A, 42
      HALT`;

    const result1 = this.assertAssembles(simpleProgram, "Simple program assembles successfully");
    this.assert(
      Array.isArray(result1.instructionDetails),
      "instructionDetails is an array"
    );
    this.assert(
      result1.instructionDetails.length === 4,
      "instructionDetails has correct length"
    );
    this.assertLineAddresses(result1, [
      [0, 0, "Comment line has address 0"],
      [1, 0, "NOP line has address 0"],
      [2, 1, "LD A, 42 line has address 1"],
      [3, 3, "HALT line has address 3"],
    ]);

    // Test with ORG directive
    const orgProgram =
      `; Header
      ORG $8000
      NOP
      HALT`;

    const result2 = this.assertAssembles(orgProgram, "ORG program assembles successfully");
    this.assertLineAddresses(result2, [
      [0, 0, "Header comment before ORG has address 0"],
      [1, 32768, "ORG line shows new address"],
      [2, 32768, "First instruction after ORG"],
      [3, 32769, "Second instruction incremented"],
    ]);

    // Test with data directives
    const dataProgram =
      `NOP
      DB "Hi"
      DEFW $1234
      HALT`;

    const result3 = this.assertAssembles(dataProgram, "Data program assembles successfully");
    this.assertLineAddresses(result3, [
      [0, 0, "NOP at address 0"],
      [1, 1, "DB at address 1"],
      [2, 3, "DEFW at address 3 (after 2-byte string)"],
      [3, 5, "HALT at address 5 (after 2-byte word)"],
    ]);

    // Test with labels (labels don't generate code but are at current address)
    const labelProgram =
    `START:
        LD A, 10
      LOOP:
        DEC A
        JR NZ, LOOP`;

    const result4 = this.assertAssembles(labelProgram, "Label program assembles successfully");
    this.assertLineAddresses(result4, [
      [0, 0, "START label at address 0"],
      [1, 0, "LD A, 10 at address 0"],
      [2, 2, "LOOP label at address 2"],
      [3, 2, "DEC A at address 2"],
      [4, 3, "JR NZ, LOOP at address 3"],
    ]);

    // Test that opcodes are included for instructions that generate code
    this.assert(
      result1.instructionDetails[0].opcodes.length === 0,
      "Comment line has no opcodes"
    );
    this.assert(
      result1.instructionDetails[1].opcodes.length === 1,
      "NOP has 1 opcode byte"
    );
    this.assert(
      result1.instructionDetails[1].opcodes[0] === 0x00,
      "NOP opcode is 0x00"
    );
    this.assert(
      result1.instructionDetails[2].opcodes.length === 2,
      "LD A, 42 has 2 opcode bytes"
    );
    this.assert(
      result1.instructionDetails[2].opcodes[0] === 0x3e,
      "LD A, n opcode is 0x3E"
    );
    this.assert(
      result1.instructionDetails[2].opcodes[1] === 42,
      "LD A, 42 immediate value is 42"
    );
  }

  // Test 1: Line parsing and comments (Grammar lines 6-7, 14-15)
  testLineParsingAndComments() {
    this.sinks.log("\nTesting Line Parsing and Comments");

    // Empty lines should be ignored
    this.assertAssemblySuccess("", []);
    this.assertAssemblySuccess("\n\n\n", []);

    // Comment-only lines
    this.assertAssemblySuccess("; This is a comment", []);
    this.assertAssemblySuccess("  ; Indented comment", []);

    // Instructions with comments
    this.assertAssemblySuccess("NOP ; Comment after instruction", [0x00]);
    this.assertAssemblySuccess("  LD A, 5  ; Load 5 into A", [0x3e, 0x05]);

    // Mixed content
    this.assertAssemblySuccess(`
      ; Program header comment
      NOP         ; First instruction
      ; Another comment
      HALT        ; End program`,
      [0x00, 0x76]
    );
  }

  // Test 2: Labels and constants (Grammar lines 10-12, 64-65)
  testLabelsAndConstants() {
    this.sinks.log("\nTesting Labels and Constants");

    // Code labels with colon
    this.assertAssemblySuccess(`
      START:
        NOP
        HALT`,
      [0x00, 0x76]
    );

    // Labels with instructions on same line
    this.assertAssemblySuccess(`
      LOOP: LD A, 10
      END:  HALT`,
      [0x3e, 0x0a, 0x76]
    );

    // EQU constants (no colon)
    this.assertAssemblySuccess(`
      VALUE EQU 42
      LD A, VALUE`,
      [0x3e, 42]
    );

    // Constants with expressions
    this.assertAssemblySuccess(`
      BASE EQU 100
      OFFSET EQU 5
      ADDR EQU BASE + OFFSET
      LD A, ADDR`,
      [0x3e, 105]
    );

    // Forward label reference
    this.assertAssemblySuccess(`
      JR FORWARD
      NOP
      FORWARD: HALT`,
      [0x18, 0x01, 0x00, 0x76]
    );

    // Duplicate label should fail
    this.assertAssemblyError(`
      LABEL: NOP
      LABEL: HALT`,
      "Duplicate label"
    );
  }

  // Test 3: All directive types (Grammar lines 17-25)
  testDirectives() {
    this.sinks.log("\nTesting Directives");

    // ORG directive
    this.assertAssemblySuccess("ORG $8000\nNOP", [0x00]);
    const orgResult = this.assembler.assemble("ORG 100\nNOP");
    this.assert(
      orgResult.success && orgResult.loadAddress === 100,
      "ORG sets load address correctly"
    );

    // DB (Define Bytes) directive
    this.assertAssemblySuccess("DB 1, 2, 3", [1, 2, 3]);
    this.assertAssemblySuccess('DB "Hello"', [45, 42, 49, 49, 52]); // ZX81 codes
    this.assertAssemblySuccess('DB 65, "BC", 68', [65, 39, 40, 68]);

    // DEFB (alias for DB)
    this.assertAssemblySuccess("DEFB 10, 20, 30", [10, 20, 30]);

    // DEFW (Define Words) directive
    this.assertAssemblySuccess("DEFW $1234", [0x34, 0x12]); // Little-endian
    this.assertAssemblySuccess("DEFW 300, 400", [44, 1, 144, 1]); // 300=0x012C, 400=0x0190

    // DEFS (Define Space) directive
    this.assertAssemblySuccess("DEFS 3", [0, 0, 0]);
    this.assertAssemblySuccess("DEFS 2, $FF", [255, 255]);

    // END directive
    this.assertAssemblySuccess(`
      NOP
      END
      HALT  ; This should be ignored`,
      [0x00]
    );

    // EQU directive (already tested in labels section but test standalone)
    this.assertAssemblyError("EQU 42", "requires a label");
  }

  // Test 4: Instructions (Grammar lines 27-31)
  testInstructions() {
    this.sinks.log("\nTesting Instructions");

    // Basic instructions without operands
    this.assertAssemblySuccess("NOP", [0x00]);
    this.assertAssemblySuccess("HALT", [0x76]);
    this.assertAssemblySuccess("SCF", [0x37]);

    // Instructions with one operand
    this.assertAssemblySuccess("INC A", [0x3c]);
    this.assertAssemblySuccess("DEC B", [0x05]);

    // Instructions with two operands
    this.assertAssemblySuccess("LD A, B", [0x78]);
    this.assertAssemblySuccess("ADD HL, BC", [0x09]);

    // Instructions with immediate values
    this.assertAssemblySuccess("LD A, 42", [0x3e, 42]);
    this.assertAssemblySuccess("LD BC, $1234", [0x01, 0x34, 0x12]);

    // Instructions with memory references
    this.assertAssemblySuccess("LD A, (HL)", [0x7e]);
    this.assertAssemblySuccess("LD A, ($8000)", [0x3a, 0x00, 0x80]);

    // Relative jump instructions
    this.assertAssemblySuccess(`
      LOOP: JR LOOP`,
      [0x18, 0xfe]
    );

    // Conditional instructions
    this.assertAssemblySuccess("RET Z", [0xc8]);
    this.assertAssemblySuccess("JP NZ, $1234", [0xc2, 0x34, 0x12]);

    // I/O instructions
    this.assertAssemblySuccess("IN A,(80)", [0xdb, 0x50]);
    this.assertAssemblySuccess("OUT (255),A", [0xd3, 0xff]);

    // Invalid mnemonic should fail
    this.assertAssemblyError("INVALID", "Unknown mnemonic");

    // Invalid operand combination should fail
    this.assertAssemblyError("LD A, B, C", "Invalid operand combination");
  }

  // Test 5: Registers and memory references (Grammar lines 34, 36-39)
  testRegistersAndMemoryReferences() {
    this.sinks.log("\nTesting Registers and Memory References");

    // All 8-bit registers
    this.assertAssemblySuccess("INC A", [0x3c]);
    this.assertAssemblySuccess("INC B", [0x04]);
    this.assertAssemblySuccess("INC C", [0x0c]);
    this.assertAssemblySuccess("INC D", [0x14]);
    this.assertAssemblySuccess("INC E", [0x1c]);
    this.assertAssemblySuccess("INC H", [0x24]);
    this.assertAssemblySuccess("INC L", [0x2c]);

    // All 16-bit register pairs
    this.assertAssemblySuccess("INC BC", [0x03]);
    this.assertAssemblySuccess("INC DE", [0x13]);
    this.assertAssemblySuccess("INC HL", [0x23]);
    this.assertAssemblySuccess("INC SP", [0x33]);

    // Special register pairs
    this.assertAssemblySuccess("PUSH AF", [0xf5]);
    this.assertAssemblySuccess("EX AF, AF'", [0x08]);

    // Indirect register addressing
    this.assertAssemblySuccess("LD A, (BC)", [0x0a]);
    this.assertAssemblySuccess("LD A, (DE)", [0x1a]);
    this.assertAssemblySuccess("LD A, (HL)", [0x7e]);

    // Memory references with addresses
    this.assertAssemblySuccess("LD A, (0x1234)", [0x3a, 0x34, 0x12]);
    this.assertAssemblySuccess("LD (0x5678), A", [0x32, 0x78, 0x56]);

    // Verify parentheses are distinguished correctly
    this.assertAssemblySuccess("LD HL, (5 + 3) * 2", [0x21, 0x10, 0x00]);
  }

  // Test 6: Expression evaluation (Grammar lines 41-46, 72-74)
  testExpressionEvaluation() {
    this.sinks.log("\nTesting Expression Evaluation");

    // Basic arithmetic
    this.assertAssemblySuccess("LD A, 5 + 3", [0x3e, 8]);
    this.assertAssemblySuccess("LD A, 10 - 4", [0x3e, 6]);
    this.assertAssemblySuccess("LD A, 3 * 4", [0x3e, 12]);
    this.assertAssemblySuccess("LD A, 15 / 3", [0x3e, 5]);

    // Operator precedence (* / before + -)
    this.assertAssemblySuccess("LD A, 2 + 3 * 4", [0x3e, 14]); // 2 + (3*4)
    this.assertAssemblySuccess("LD A, 10 - 6 / 2", [0x3e, 7]); // 10 - (6/2)

    // Parentheses for grouping
    this.assertAssemblySuccess("LD A, (2 + 3) * 4", [0x3e, 20]);
    this.assertAssemblySuccess("LD A, 20 / (2 + 3)", [0x3e, 4]);

    // Complex expressions
    this.assertAssemblySuccess("LD A, (5 + 3) * (4 - 2)", [0x3e, 16]);

    // Expressions with symbols
    this.assertAssemblySuccess(`
      BASE EQU 100
      OFFSET EQU 25
      LD A, BASE + OFFSET * 2`,
      [0x3e, 150]
    );

    // Negative numbers
    this.assertAssemblySuccess("LD A, -(5) + 10", [0x3e, 5]);

    // Division by zero should fail assembly
    this.assertAssemblyError("LD A, 10 / 0", "Division by zero");
  }

  // Test 7: All number formats (Grammar lines 48-51)
  testNumberFormats() {
    this.sinks.log("\nTesting Number Formats");

    // Decimal numbers
    this.assertAssemblySuccess("LD A, 42", [0x3e, 42]);
    this.assertAssemblySuccess("LD A, 0", [0x3e, 0]);
    this.assertAssemblySuccess("LD A, 255", [0x3e, 255]);

    // Negative decimal numbers
    this.assertAssemblySuccess("LD A, -1", [0x3e, 255]); // Two's complement

    // Hexadecimal formats
    this.assertAssemblySuccess("LD A, $42", [0x3e, 0x42]);
    this.assertAssemblySuccess("LD A, 0x42", [0x3e, 0x42]);
    this.assertAssemblySuccess("LD A, 42H", [0x3e, 0x42]);
    this.assertAssemblySuccess("LD A, $FF", [0x3e, 255]);

    // Binary numbers
    this.assertAssemblySuccess("LD A, %10101010", [0x3e, 0xaa]);
    this.assertAssemblySuccess("LD A, %11111111", [0x3e, 255]);
    this.assertAssemblySuccess("LD A, %0", [0x3e, 0]);

    // 16-bit numbers
    this.assertAssemblySuccess("LD HL, $1234", [0x21, 0x34, 0x12]);
    this.assertAssemblySuccess("LD HL, 65535", [0x21, 0xff, 0xff]);

    // Mixed formats in expressions
    this.assertAssemblySuccess("LD A, $10 + %1010 + 5", [0x3e, 31]); // 16 + 10 + 5
  }

  // Test 8: String and character literals (Grammar lines 53-55)
  testStringAndCharacterLiterals() {
    this.sinks.log("\nTesting String and Character Literals");

    // String literals in DB
    this.assertAssemblySuccess('DB "Hello"', [45, 42, 49, 49, 52]);
    this.assertAssemblySuccess('DB "A"', [38]);
    this.assertAssemblySuccess('DB ""', []);
    this.assertAssemblySuccess('DB " £$:?()><=+-*/;,.09AZaz"',
      [0, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 37, 38, 63, 38, 63]);
    this.assertAssemblySuccess('DB "▘▞▒█▗", 32, 65, 255', [1, 6, 8, 128, 135, 32, 65, 255]);
    this.assertAssemblySuccess('DB "A\\nB\\rC\\0"', [38, 118, 39, 118, 40, 0]);
    this.assertAssemblySuccess("LD A, '\\n'", [0x3e, 118]);
    for (const char of ['!', '%', '&', '[', ']', '_', '^', '|', 'é']) {
      this.assertAssemblyError(`DB "${char}"`, 'not in the ZX81 character set');
    }

    // String with special characters
    this.assertAssemblySuccess(
      'DB "Line 1", 10, "Line 2"',
      [49, 46, 51, 42, 0, 29, 10, 49, 46, 51, 42, 0, 30]
    );

    // Non-printable characters via chr()
    this.assertAssemblySuccess(
      "DB chr(9), chr(10), chr(13), chr(0)",
      [9, 10, 13, 0]
    ); // Numeric bytes keep their values regardless of their display glyphs.

    // Character literals
    this.assertAssemblySuccess("LD A, 'A'", [0x3e, 38]);
    this.assertAssemblySuccess("LD A, '0'", [0x3e, 28]);
    this.assertAssemblySuccess("LD A, ' '", [0x3e, 0]);
    this.assertAssemblyError("LD A, '['", "not in the ZX81 character set");

    // Character literals in expressions
    this.assertAssemblySuccess("LD A, 'A' + 1", [0x3e, 39]);

    // Test DB strings with trailing spaces for address tracking
    this.assertAssemblySuccess('DB "Hello "', [45, 42, 49, 49, 52, 0]); // String with one trailing space
    this.assertAssemblySuccess('DB "Test  "', [57, 42, 56, 57, 0, 0]); // String with two trailing spaces
    this.assertAssemblySuccess('DB " Start"', [0, 56, 57, 38, 55, 57]); // String with leading space
    this.assertAssemblySuccess('DB " Mid "', [0, 50, 46, 41, 0]); // String with both leading and trailing space

    // Test that address tracking works correctly with trailing spaces in DB strings
    const trailingSpacesProgram =
    ` NOP
      DB "Ho "
      DEFW $1234
      HALT`;

    const result5 = this.assertAssembles(trailingSpacesProgram, "Trailing spaces program assembles successfully");
    this.assertLineAddresses(result5, [
      [0, 0, "NOP at address 0"],
      [1, 1, "DB 'Ho ' at address 1"],
      [2, 4, "DEFW at address 4 (after 3-byte string with space)"],
      [3, 6, "HALT at address 6 (after 2-byte word)"],
    ]);

    // Test multiple DB strings with trailing spaces
    const multipleSpacesProgram =
      `START:
        DB "A "
        DB "BB  "
        DB "CCC   "
      LOOP:
        LD A, 42
        HALT`;

    const result6 = this.assertAssembles(multipleSpacesProgram, "Multiple trailing spaces program assembles successfully");
    this.assertLineAddresses(result6, [
      [0, 0, "START label at address 0"],
      [1, 0, "First DB 'A ' at address 0"],
      [2, 2, "Second DB 'BB  ' at address 2 (after 2-byte string)"],
      [3, 6, "Third DB 'CCC   ' at address 6 (after 4-byte string)"],
      [4, 12, "LOOP label at address 12 (after 6-byte string)"],
      [5, 12, "LD A, 42 at address 12"],
      [6, 14, "HALT at address 14"],
    ]);

    // Test DB string with only spaces
    const onlySpacesProgram =
    ` NOP
      DB "   "
      NOP`;

    const result7 = this.assertAssembles(onlySpacesProgram, "Only spaces string program assembles successfully");
    this.assertLineAddresses(result7, [
      [0, 0, "First NOP at address 0"],
      [1, 1, "DB '   ' at address 1"],
      [2, 4, "Second NOP at address 4 (after 3-space string)"],
    ]);

    // CRITICAL TEST: Verify that we can access bytes at specific addresses
    // This test would have caught the original issue where address 0x337 returned 0
    const addressAccessProgram = `
      MSG1: DB "Hello World     "  ; 16 bytes, ends at address 15
      MSG2: DB "Test Message    "  ; 16 bytes, ends at address 31
      CODE:
        LD A, 42      ; Should be at address 32 (0x20)
        LD (100), A   ; Should be at address 34 (0x22)
        NOP           ; Should be at address 37 (0x25)`;

    const result8 = this.assertAssembles(addressAccessProgram, "Address access test program assembles successfully");

    // Test accessing bytes at specific addresses through instruction details
    const getByteAtAddress = (addr) => {
      for (const detail of result8.instructionDetails) {
        const startAddr = detail.startAddress;
        const endAddr = startAddr + (detail.opcodes?.length || 0) - 1;
        if (startAddr <= addr && endAddr >= addr && detail.opcodes) {
          return detail.opcodes[addr - startAddr];
        }
      }
      return null; // Address not found
    };

    // Test that we can correctly access bytes at specific addresses
    this.assert(getByteAtAddress(0) === 45, "Address 0 contains 'H' (45)"); // First byte of "Hello World"
    this.assert(getByteAtAddress(15) === 0, "Address 15 contains space (0)"); // Last trailing space of MSG1
    this.assert(getByteAtAddress(16) === 57, "Address 16 contains 'T' (57)"); // First byte of "Test Message"
    this.assert(getByteAtAddress(31) === 0, "Address 31 contains space (0)"); // Last trailing space of MSG2
    this.assert(
      getByteAtAddress(32) === 0x3e,
      "Address 32 contains LD A,n opcode (0x3E)"
    ); // LD A, 42
    this.assert(
      getByteAtAddress(33) === 42,
      "Address 33 contains immediate value (42)"
    ); // LD A, 42
    this.assert(
      getByteAtAddress(34) === 0x32,
      "Address 34 contains LD (nn),A opcode (0x32)"
    ); // LD (100), A
    this.assert(
      getByteAtAddress(35) === 100,
      "Address 35 contains address low byte (100)"
    ); // LD (100), A
    this.assert(
      getByteAtAddress(36) === 0,
      "Address 36 contains address high byte (0)"
    ); // LD (100), A
    this.assert(
      getByteAtAddress(37) === 0x00,
      "Address 37 contains NOP opcode (0x00)"
    ); // NOP

    // Test that accessing invalid addresses returns null
    this.assert(
      getByteAtAddress(1000) === null,
      "Invalid address returns null"
    );

    // Error cases
    this.assertAssemblyError("LD A, 'AB'", "Unterminated character literal");
    this.assertAssemblyError("LD A, ''", "Empty character literal");
  }

  // Test 9: Function calls (Grammar line 58)
  testFunctionCalls() {
    this.sinks.log("\nTesting Function Calls");

    // len() function with DB strings
    this.assertAssemblySuccess(`
      MESSAGE: DB "Hello World"
      LD A, len(MESSAGE)`,
      [45, 42, 49, 49, 52, 0, 60, 52, 55, 49, 41, 0x3e, 11]
    );

    // len() in expressions
    this.assertAssemblySuccess(`
      TEXT: DB "Test"
      LD A, len(TEXT) + 5`,
      [57, 42, 56, 57, 0x3e, 9]
    );

    // len() with empty string
    this.assertAssemblySuccess(`
      EMPTY: DB ""
      LD A, len(EMPTY)`,
      [0x3e, 0]
    );

    // chr() function tests
    this.assertAssemblySuccess("LD A, chr(65)", [0x3e, 65]); // chr() preserves numeric bytes
    this.assertAssemblySuccess("DB chr(0)", [0]);

    // Error cases
    this.assertAssemblyError("LD A, len(UNDEFINED)", "not found");
    this.assertAssemblyError(`
      NOTDB: EQU 42
      LD A, len(NOTDB)`,
      "not a DB statement"
    );
  }

  // Test 10: Error handling and edge cases
  testErrorHandling() {
    this.sinks.log("\nTesting Error Handling");

    // Syntax errors
    this.assertAssemblyError("LD A B", "Invalid operand combination");
    this.assertAssemblyError("123INVALID", "Syntax error");

    // Undefined symbols
    this.assertAssemblyError("LD A, UNDEFINED", "Unknown symbol");
    this.assertAssemblyError("JR UNDEFINED", "Unknown symbol");

    // Invalid operands
    this.assertAssemblyError("LD 42, A", "Invalid operand");
    this.assertAssemblyError("INC 42", "Invalid operand");

    // Out of range values
    this.assertAssemblyError("LD A, 256", "8-bit immediate value out of range");

    // Relative jump out of range
    this.assertAssemblyError(`
      ORG 0
      JR FAR
      DEFS 200, 0
      FAR: NOP`,
      "out of range"
    );

    // Multiple ORG directives should now be allowed
    this.assertAssemblySuccess(`
      ORG 100
      NOP
      ORG 200
      HALT`,
      [0x00, 0x76] // NOP at 100, HALT at 200
    );
  }

  // Test 11: Complex programs combining multiple features
  testComplexPrograms() {
    this.sinks.log("\nTesting Complex Programs");

    // Program with all grammar features
    const complexProgram = `
      ; Complex Z80 Assembly Program
      ; Tests multiple grammar features together
      
      ; Constants
      BUFFER_SIZE EQU 16
      START_ADDR EQU $8000 + BUFFER_SIZE
      
      ; Set origin
      ORG START_ADDR
      
      ; Main program
      MAIN:
          LD HL, BUFFER          ; Point to buffer
          LD BC, BUFFER_SIZE     ; Size in BC
          LD A, 'X'              ; Fill character
          
      FILL_LOOP:
          LD (HL), A             ; Store character
          INC HL                 ; Next position
          DEC BC                 ; Decrement counter
          LD A, B                ; Check if BC = 0
          OR C
          JR NZ, FILL_LOOP       ; Continue if not zero
          
          ; Print message
          LD HL, MESSAGE
          CALL PRINT_STRING
          
          HALT                   ; End program
          
      ; Data section
      BUFFER:
          DEFS BUFFER_SIZE, 0    ; Reserve buffer space
          
      MESSAGE:
          DB "Program complete.", 255
          
      ; Subroutine
      PRINT_STRING:
          LD A, (HL)             ; Get character
          CP 255                 ; Space is zero in ZX81 text, so use a separate terminator
          RET Z                  ; Return if end of string
          ; Output character code would go here
          INC HL                 ; Next character
          JR PRINT_STRING        ; Continue
          
      END                        ; End of program
      `;

    this.assertAssemblySuccess(
      complexProgram,
      [
        0x21, 0x26, 0x80, 0x01, 0x10, 0x00, 0x3e, 0x3d, 0x77, 0x23, 0x0b, 0x78,
        0xb1, 0x20, 0xf9, 0x21, 0x36, 0x80, 0xcd, 0x48, 0x80, 0x76, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 53, 55, 52, 44, 55, 38, 50, 0, 40, 52,
        50, 53, 49, 42, 57, 42, 27, 255, 0x7e, 0xfe, 255, 0xc8,
        0x23, 0x18, 0xf9,
      ]
    );

    // Program testing operator precedence and expressions
    const mathProgram = `
      BASE EQU 100
      MULTIPLIER EQU 3
      OFFSET EQU 7
      
      ; Test complex expressions
      VALUE1 EQU BASE + MULTIPLIER * OFFSET    ; Should be 100 + (3 * 7) = 121
      VALUE2 EQU (BASE + MULTIPLIER) * OFFSET  ; Should be (100 + 3) * 7 = 721
      
      START:
          LD A, VALUE1           ; Load 121
          LD B, VALUE2 / 100     ; Load 7 (721/100 = 7)
          LD C, 'A' + VALUE1 - BASE  ; Load 59 (38 + 121 - 100)
          HALT
      `;

    this.assertAssemblySuccess(
      mathProgram,
      [0x3e, 0x79, 0x06, 0x07, 0x0e, 0x3b, 0x76]
    );

    // Program with forward and backward references
    const jumpProgram = `
      JR FORWARD        ; Forward reference
      
      BACKWARD: 
          LD A, 42
          RET
          
      FORWARD:
          CALL BACKWARD     ; Backward reference  
          JR END_PROG      ; Forward reference
          
      END_PROG:
          HALT
      `;

    this.assertAssemblySuccess(
      jumpProgram,
      [0x18, 0x03, 0x3e, 0x2a, 0xc9, 0xcd, 0x02, 0x00, 0x18, 0x00, 0x76]
    );
  }

  // Test 12: Comprehensive instruction coverage - every supported mnemonic
  testComprehensiveInstructions() {
    this.sinks.log("\nTesting Comprehensive Instruction Coverage");

    // No operand instructions
    this.assertAssemblySuccess("NOP", [0x00]);
    this.assertAssemblySuccess("HALT", [0x76]);
    this.assertAssemblySuccess("RLCA", [0x07]);
    this.assertAssemblySuccess("SCF", [0x37]);
    this.assertAssemblySuccess("CCF", [0x3f]);
    this.assertAssemblySuccess("CPL", [0x2f]);
    this.assertAssemblySuccess("NEG", [0xed, 0x44]);
    this.assertAssemblySuccess("LDIR", [0xed, 0xb0]);
    this.assertAssemblySuccess("CPIR", [0xed, 0xb1]);
    this.assertAssemblySuccess("EXX", [0xd9]);
    this.assertAssemblySuccess("BIT 7,B", [0xcb, 0x78]);
    this.assertAssemblySuccess("BIT 7,(HL)", [0xcb, 0x7e]);
    this.assertAssemblySuccess("RET", [0xc9]);

    // 8-bit increment/decrement
    this.assertAssemblySuccess("DEC A", [0x3d]);
    this.assertAssemblySuccess("DEC C", [0x0d]);
    this.assertAssemblySuccess("DEC D", [0x15]);
    this.assertAssemblySuccess("DEC E", [0x1d]);
    this.assertAssemblySuccess("DEC H", [0x25]);
    this.assertAssemblySuccess("DEC L", [0x2d]);

    // 16-bit increment/decrement
    this.assertAssemblySuccess("DEC BC", [0x0b]);
    this.assertAssemblySuccess("DEC DE", [0x1b]);
    this.assertAssemblySuccess("DEC HL", [0x2b]);
    this.assertAssemblySuccess("DEC SP", [0x3b]);

    // Arithmetic with register
    this.assertAssemblySuccess("ADD A,B", [0x80]);
    this.assertAssemblySuccess("ADD A,C", [0x81]);
    this.assertAssemblySuccess("ADD A,D", [0x82]);
    this.assertAssemblySuccess("ADD A,E", [0x83]);
    this.assertAssemblySuccess("ADD A,H", [0x84]);
    this.assertAssemblySuccess("ADD A,L", [0x85]);
    this.assertAssemblySuccess("ADD A,A", [0x87]);

    // Arithmetic with immediate
    this.assertAssemblySuccess("ADD A,42", [0xc6, 0x2a]);
    this.assertAssemblySuccess("ADC A,42", [0xce, 0x2a]);
    this.assertAssemblySuccess("CP 42", [0xfe, 0x2a]);
    this.assertAssemblySuccess("OR 42", [0xf6, 0x2a]);
    this.assertAssemblySuccess("XOR 42", [0xee, 0x2a]);
    this.assertAssemblySuccess("AND 42", [0xe6, 0x2a]);

    // Arithmetic with register (variants)
    this.assertAssemblySuccess("SUB B", [0x90]);
    this.assertAssemblySuccess("CP B", [0xb8]);
    this.assertAssemblySuccess("OR B", [0xb0]);
    this.assertAssemblySuccess("AND B", [0xa0]);

    // Stack operations
    this.assertAssemblySuccess("POP BC", [0xc1]);
    this.assertAssemblySuccess("POP DE", [0xd1]);
    this.assertAssemblySuccess("POP HL", [0xe1]);
    this.assertAssemblySuccess("POP AF", [0xf1]);

    // Jump and call instructions
    this.assertAssemblySuccess("CALL 1234", [0xcd, 0xd2, 0x04]);
    this.assertAssemblySuccess("JP 1234", [0xc3, 0xd2, 0x04]);
    this.assertAssemblySuccess("JR 10", [0x18, 0x08]);

    // Bit shift operations
    this.assertAssemblySuccess("SLA A", [0xcb, 0x27]);
    this.assertAssemblySuccess("SLA B", [0xcb, 0x20]);
    this.assertAssemblySuccess("SRA A", [0xcb, 0x2f]);
    this.assertAssemblySuccess("SRL A", [0xcb, 0x3f]);

    // Bit test operations
    this.assertAssemblySuccess("BIT 0,A", [0xcb, 0x47]);
    this.assertAssemblySuccess("BIT 1,A", [0xcb, 0x4f]);
    this.assertAssemblySuccess("BIT 7,A", [0xcb, 0x7f]);
    this.assertAssemblySuccess("BIT 7,E", [0xcb, 0x7b]);
    this.assertAssemblySuccess("BIT 7,D", [0xcb, 0x7a]);

    // Additional rotate instructions
    this.assertAssemblySuccess("RLA", [0x17]);
    this.assertAssemblySuccess("RRA", [0x1f]);
    this.assertAssemblySuccess("RRCA", [0x0f]);

    // CB-prefixed rotate instructions
    this.assertAssemblySuccess("RLC A", [0xcb, 0x07]);
    this.assertAssemblySuccess("RLC B", [0xcb, 0x00]);
    this.assertAssemblySuccess("RLC (HL)", [0xcb, 0x06]);
    this.assertAssemblySuccess("RRC A", [0xcb, 0x0f]);
    this.assertAssemblySuccess("RRC B", [0xcb, 0x08]);
    this.assertAssemblySuccess("RRC (HL)", [0xcb, 0x0e]);
    this.assertAssemblySuccess("RL A", [0xcb, 0x17]);
    this.assertAssemblySuccess("RL B", [0xcb, 0x10]);
    this.assertAssemblySuccess("RL (HL)", [0xcb, 0x16]);
    this.assertAssemblySuccess("RR A", [0xcb, 0x1f]);
    this.assertAssemblySuccess("RR B", [0xcb, 0x18]);
    this.assertAssemblySuccess("RR (HL)", [0xcb, 0x1e]);

    // SET bit operations
    this.assertAssemblySuccess("SET 0,A", [0xcb, 0xc7]);
    this.assertAssemblySuccess("SET 0,B", [0xcb, 0xc0]);
    this.assertAssemblySuccess("SET 0,(HL)", [0xcb, 0xc6]);
    this.assertAssemblySuccess("SET 1,A", [0xcb, 0xcf]);
    this.assertAssemblySuccess("SET 1,B", [0xcb, 0xc8]);
    this.assertAssemblySuccess("SET 1,(HL)", [0xcb, 0xce]);
    this.assertAssemblySuccess("SET 7,A", [0xcb, 0xff]);
    this.assertAssemblySuccess("SET 7,B", [0xcb, 0xf8]);
    this.assertAssemblySuccess("SET 7,(HL)", [0xcb, 0xfe]);

    // RES bit operations
    this.assertAssemblySuccess("RES 0,A", [0xcb, 0x87]);
    this.assertAssemblySuccess("RES 0,B", [0xcb, 0x80]);
    this.assertAssemblySuccess("RES 0,(HL)", [0xcb, 0x86]);
    this.assertAssemblySuccess("RES 1,A", [0xcb, 0x8f]);
    this.assertAssemblySuccess("RES 1,B", [0xcb, 0x88]);
    this.assertAssemblySuccess("RES 1,(HL)", [0xcb, 0x8e]);
    this.assertAssemblySuccess("RES 7,A", [0xcb, 0xbf]);
    this.assertAssemblySuccess("RES 7,B", [0xcb, 0xb8]);
    this.assertAssemblySuccess("RES 7,(HL)", [0xcb, 0xbe]);

    // SBC (Subtract with Carry) operations
    this.assertAssemblySuccess("SBC A,A", [0x9f]);
    this.assertAssemblySuccess("SBC A,B", [0x98]);
    this.assertAssemblySuccess("SBC A,C", [0x99]);
    this.assertAssemblySuccess("SBC A,D", [0x9a]);
    this.assertAssemblySuccess("SBC A,E", [0x9b]);
    this.assertAssemblySuccess("SBC A,H", [0x9c]);
    this.assertAssemblySuccess("SBC A,L", [0x9d]);
    this.assertAssemblySuccess("SBC A,(HL)", [0x9e]);
    this.assertAssemblySuccess("SBC A,42", [0xde, 42]);

    // Conditional returns
    this.assertAssemblySuccess("RET Z", [0xc8]);
    this.assertAssemblySuccess("RET NZ", [0xc0]);
    this.assertAssemblySuccess("RET C", [0xd8]);
    this.assertAssemblySuccess("RET NC", [0xd0]);

    // Conditional jumps
    this.assertAssemblySuccess("JP Z,1234", [0xca, 0xd2, 0x04]);
    this.assertAssemblySuccess("JP NZ,1234", [0xc2, 0xd2, 0x04]);
    this.assertAssemblySuccess("JP C,1234", [0xda, 0xd2, 0x04]);
    this.assertAssemblySuccess("JP NC,1234", [0xd2, 0xd2, 0x04]);

    // Conditional relative jumps
    this.assertAssemblySuccess("JR Z,10", [0x28, 0x08]);
    this.assertAssemblySuccess("JR NZ,10", [0x20, 0x08]);
    this.assertAssemblySuccess("JR C,10", [0x38, 0x08]);
    this.assertAssemblySuccess("JR NC,10", [0x30, 0x08]);

    // Additional load variants
    this.assertAssemblySuccess("LD B,C", [0x41]);
    this.assertAssemblySuccess("LD L,A", [0x6f]);

    // Load with immediate for all registers
    this.assertAssemblySuccess("LD B,42", [0x06, 0x2a]);
    this.assertAssemblySuccess("LD C,42", [0x0e, 0x2a]);
    this.assertAssemblySuccess("LD D,42", [0x16, 0x2a]);
    this.assertAssemblySuccess("LD E,42", [0x1e, 0x2a]);
    this.assertAssemblySuccess("LD H,42", [0x26, 0x2a]);
    this.assertAssemblySuccess("LD L,42", [0x2e, 0x2a]);

    // 16-bit loads
    this.assertAssemblySuccess("LD DE,1234", [0x11, 0xd2, 0x04]);
    this.assertAssemblySuccess("LD HL,1234", [0x21, 0xd2, 0x04]);
    this.assertAssemblySuccess("LD SP,1234", [0x31, 0xd2, 0x04]);

    // Exchange instructions
    this.assertAssemblySuccess("EX DE,HL", [0xeb]);

    // Additional arithmetic variants
    this.assertAssemblySuccess("SUB C", [0x91]);
    this.assertAssemblySuccess("SUB D", [0x92]);
    this.assertAssemblySuccess("SUB E", [0x93]);
    this.assertAssemblySuccess("OR C", [0xb1]);
    this.assertAssemblySuccess("OR D", [0xb2]);
    this.assertAssemblySuccess("AND C", [0xa1]);
    this.assertAssemblySuccess("AND D", [0xa2]);

    // DJNZ instruction
    this.assertAssemblySuccess("DJNZ 10", [0x10, 0x08]);

    // Conditional CALL instructions
    this.assertAssemblySuccess("CALL Z,1234", [0xcc, 0xd2, 0x04]);
    this.assertAssemblySuccess("CALL NZ,1234", [0xc4, 0xd2, 0x04]);
    this.assertAssemblySuccess("CALL C,1234", [0xdc, 0xd2, 0x04]);
    this.assertAssemblySuccess("CALL NC,1234", [0xd4, 0xd2, 0x04]);

    // Memory load/store operations
    this.assertAssemblySuccess("LD (1234H),HL", [0x22, 0x34, 0x12]);
    this.assertAssemblySuccess("LD HL,(1234H)", [0x2a, 0x34, 0x12]);

    // Stack exchange
    this.assertAssemblySuccess("EX (SP),HL", [0xe3]);

    // Indirect jump
    this.assertAssemblySuccess("JP (HL)", [0xe9]);

    // Additional register-to-register LD variants
    this.assertAssemblySuccess("LD B,B", [0x40]);
    this.assertAssemblySuccess("LD B,D", [0x42]);
    this.assertAssemblySuccess("LD B,E", [0x43]);
    this.assertAssemblySuccess("LD B,L", [0x45]);
    this.assertAssemblySuccess("LD C,B", [0x48]);
    this.assertAssemblySuccess("LD C,C", [0x49]);
    this.assertAssemblySuccess("LD C,D", [0x4a]);
    this.assertAssemblySuccess("LD C,E", [0x4b]);
    this.assertAssemblySuccess("LD C,H", [0x4c]);
    this.assertAssemblySuccess("LD C,L", [0x4d]);
    this.assertAssemblySuccess("LD C,(HL)", [0x4e]);
    this.assertAssemblySuccess("LD D,B", [0x50]);
    this.assertAssemblySuccess("LD D,C", [0x51]);
    this.assertAssemblySuccess("LD D,D", [0x52]);
    this.assertAssemblySuccess("LD D,E", [0x53]);
    this.assertAssemblySuccess("LD D,H", [0x54]);
    this.assertAssemblySuccess("LD D,L", [0x55]);
    this.assertAssemblySuccess("LD D,(HL)", [0x56]);
    this.assertAssemblySuccess("LD E,B", [0x58]);
    this.assertAssemblySuccess("LD E,C", [0x59]);
    this.assertAssemblySuccess("LD E,D", [0x5a]);
    this.assertAssemblySuccess("LD E,E", [0x5b]);
    this.assertAssemblySuccess("LD E,H", [0x5c]);
    this.assertAssemblySuccess("LD E,L", [0x5d]);
    this.assertAssemblySuccess("LD E,(HL)", [0x5e]);
    this.assertAssemblySuccess("LD H,B", [0x60]);
    this.assertAssemblySuccess("LD H,C", [0x61]);
    this.assertAssemblySuccess("LD H,D", [0x62]);
    this.assertAssemblySuccess("LD H,E", [0x63]);
    this.assertAssemblySuccess("LD H,H", [0x64]);
    this.assertAssemblySuccess("LD H,L", [0x65]);
    this.assertAssemblySuccess("LD H,(HL)", [0x66]);
    this.assertAssemblySuccess("LD L,B", [0x68]);
    this.assertAssemblySuccess("LD L,C", [0x69]);
    this.assertAssemblySuccess("LD L,D", [0x6a]);
    this.assertAssemblySuccess("LD L,E", [0x6b]);
    this.assertAssemblySuccess("LD L,H", [0x6c]);
    this.assertAssemblySuccess("LD L,L", [0x6d]);
    this.assertAssemblySuccess("LD L,(HL)", [0x6e]);

    // Arithmetic with memory
    this.assertAssemblySuccess("ADD A,(HL)", [0x86]);
    this.assertAssemblySuccess("SUB (HL)", [0x96]);

    // XOR register variants
    this.assertAssemblySuccess("XOR B", [0xa8]);
    this.assertAssemblySuccess("XOR C", [0xa9]);
    this.assertAssemblySuccess("XOR D", [0xaa]);
    this.assertAssemblySuccess("XOR E", [0xab]);
    this.assertAssemblySuccess("XOR H", [0xac]);
    this.assertAssemblySuccess("XOR L", [0xad]);
    this.assertAssemblySuccess("XOR (HL)", [0xae]);

    // CP register variants
    this.assertAssemblySuccess("CP C", [0xb9]);
    this.assertAssemblySuccess("CP D", [0xba]);
    this.assertAssemblySuccess("CP E", [0xbb]);
    this.assertAssemblySuccess("CP H", [0xbc]);
    this.assertAssemblySuccess("CP L", [0xbd]);
    this.assertAssemblySuccess("CP A", [0xbf]);
  }

  // Test: Case Insensitivity
  testCaseInsensitivity() {
    this.sinks.log("\nTesting Case Insensitivity");

    // Test instructions in different cases
    this.assertAssemblySuccess("nop", [0x00]);
    this.assertAssemblySuccess("NOP", [0x00]);
    this.assertAssemblySuccess("Nop", [0x00]);
    this.assertAssemblySuccess("nOp", [0x00]);

    this.assertAssemblySuccess("halt", [0x76]);
    this.assertAssemblySuccess("HALT", [0x76]);
    this.assertAssemblySuccess("Halt", [0x76]);

    // Test registers in different cases
    this.assertAssemblySuccess("ld a,b", [0x78]);
    this.assertAssemblySuccess("LD A,B", [0x78]);
    this.assertAssemblySuccess("Ld A,b", [0x78]);
    this.assertAssemblySuccess("LD a,B", [0x78]);

    this.assertAssemblySuccess("inc bc", [0x03]);
    this.assertAssemblySuccess("INC BC", [0x03]);
    this.assertAssemblySuccess("Inc Bc", [0x03]);

    this.assertAssemblySuccess("dec hl", [0x2b]);
    this.assertAssemblySuccess("DEC HL", [0x2b]);
    this.assertAssemblySuccess("Dec Hl", [0x2b]);

    // Test memory references in different cases
    this.assertAssemblySuccess("ld a,(hl)", [0x7e]);
    this.assertAssemblySuccess("LD A,(HL)", [0x7e]);
    this.assertAssemblySuccess("Ld A,(Hl)", [0x7e]);

    this.assertAssemblySuccess("ld a,(bc)", [0x0a]);
    this.assertAssemblySuccess("LD A,(BC)", [0x0a]);
    this.assertAssemblySuccess("Ld a,(Bc)", [0x0a]);

    // Test condition codes in different cases
    this.assertAssemblySuccess("ret z", [0xc8]);
    this.assertAssemblySuccess("RET Z", [0xc8]);
    this.assertAssemblySuccess("Ret Z", [0xc8]);
    this.assertAssemblySuccess("ret Z", [0xc8]);

    this.assertAssemblySuccess("jp nz,1234", [0xc2, 0xd2, 0x04]);
    this.assertAssemblySuccess("JP NZ,1234", [0xc2, 0xd2, 0x04]);
    this.assertAssemblySuccess("Jp Nz,1234", [0xc2, 0xd2, 0x04]);

    this.assertAssemblySuccess("jr nc,10", [0x30, 0x08]);
    this.assertAssemblySuccess("JR NC,10", [0x30, 0x08]);
    this.assertAssemblySuccess("Jr Nc,10", [0x30, 0x08]);

    // Test directives in different cases
    this.assertAssemblySuccess("org $8000", []);
    this.assertAssemblySuccess("ORG $8000", []);
    this.assertAssemblySuccess("Org $8000", []);

    // Test with mixed case hex numbers
    this.assertAssemblySuccess("ld a,$ff", [0x3e, 0xff]);
    this.assertAssemblySuccess("LD A,$FF", [0x3e, 0xff]);
    this.assertAssemblySuccess("ld a,$Ff", [0x3e, 0xff]);
    this.assertAssemblySuccess("ld a,$fF", [0x3e, 0xff]);

    this.assertAssemblySuccess("ld a,0xff", [0x3e, 0xff]);
    this.assertAssemblySuccess("LD A,0xFF", [0x3e, 0xff]);
    this.assertAssemblySuccess("ld a,0xFf", [0x3e, 0xff]);

    // Test hex suffix notation
    this.assertAssemblySuccess("ld a,42h", [0x3e, 0x42]);
    this.assertAssemblySuccess("LD A,42H", [0x3e, 0x42]);
    this.assertAssemblySuccess("ld a,42H", [0x3e, 0x42]);
    this.assertAssemblySuccess("LD A,42h", [0x3e, 0x42]);

    this.assertAssemblySuccess("ld a,ffh", [0x3e, 0xff]);
    this.assertAssemblySuccess("LD A,FFH", [0x3e, 0xff]);
    this.assertAssemblySuccess("ld a,FfH", [0x3e, 0xff]);

    // Test labels and constants in different cases
    const mixedCaseProgram = `
            start:
                LD A, value
                HALT
            VALUE equ 42
            Start2:
                ld b, VALUE
                halt
        `;
    this.assertAssembles(mixedCaseProgram, "Mixed case labels and constants");

    // Test EQU directive in different cases
    const equProgram = `
            value1 EQU 10
            VALUE2 equ 20
            Value3 Equ 30
            LD A, value1
            LD B, VALUE2
            LD C, Value3
        `;
    this.assertAssembles(equProgram, "EQU directive case insensitivity");

    // Test DB directive with mixed case
    this.assertAssemblySuccess('db "Hello"', [45, 42, 49, 49, 52]);
    this.assertAssemblySuccess('DB "Hello"', [45, 42, 49, 49, 52]);
    this.assertAssemblySuccess('Db "Hello"', [45, 42, 49, 49, 52]);

    // Test DEFW directive
    this.assertAssemblySuccess("defw $1234", [0x34, 0x12]);
    this.assertAssemblySuccess("DEFW $1234", [0x34, 0x12]);
    this.assertAssemblySuccess("Defw $1234", [0x34, 0x12]);

    // Test complex mixed case program
    const complexProgram = `
            ; Mixed case complex program
            buffer_size equ 16
            START_ADDR EQU $8000

            org START_ADDR

            main:
                ld hl, Buffer
                ld bc, BUFFER_SIZE
                ld a, 'X'

            Fill_Loop:
                ld (hl), a
                inc hl
                dec bc
                ld a, b
                or c
                jr nz, FILL_LOOP

                halt

            buffer:
                defs BUFFER_SIZE, 0
        `;
    this.assertAssembles(complexProgram, "Complex mixed case program");
  }

  // Test 14: Branch range limits
  testBranchRange() {
    this.sinks.log("\nTesting Branch Range Limits");

    // Test 1: 127 NOPs forward - should succeed
    let sourceCode127 = `
      ORG 32768
      START:
      JR TARGET127        ; Forward relative jump
`;
    // Add exactly 127 NOPs
    for (let i = 0; i < 127; i++) {
      sourceCode127 += "    NOP\n";
    }
    sourceCode127 += `
      TARGET127:
        HALT
`;

    this.assertAssembles(sourceCode127, "Forward branch with 127 NOPs should succeed");

    // Test 2: 128 NOPs forward - should fail
    let sourceCode128 = `
      ORG 32768
      START:
      JR TARGET128        ; Forward relative jump
      `;
    // Add exactly 128 NOPs
    for (let i = 0; i < 128; i++) {
      sourceCode128 += "NOP\n";
    }
    sourceCode128 += `
      TARGET128: ; 32768+2+128=32898
    HALT
`;
    const result128 = this.assembler.assemble(sourceCode128);
    this.assert(
      !result128.success,
      "Forward branch with 128 NOPs should fail",
      result128.success
        ? "Expected failure but got success"
        : "Correctly failed as expected"
    );

    // Test 3: 125 NOPs backward - should succeed (offset = -128, just within range)
    let sourceCode125Back = `
      ORG 32768
    TARGET125:
      NOP              ; One instruction at target (1 byte)
`;

    // Add exactly 125 NOPs (125 bytes)
    for (let i = 0; i < 125; i++) {
      sourceCode125Back += "NOP\n";
    }
    sourceCode125Back += `
          JR TARGET125        ; Backward relative jump (offset = 0 - (1+125+2) = -128)
    HALT
`;

    this.assertAssembles(sourceCode125Back, "Backward branch with 125 NOPs should succeed (offset -128)");

    // Test 4: 127 NOPs backward - should fail (offset = -129, out of range)
    let sourceCode127Back = `
      ORG 32768
    TARGET127:
`;

    // Add exactly 127 NOPs
    for (let i = 0; i < 127; i++) {
      sourceCode127Back += "    NOP\n";
    }

    sourceCode127Back += `
      JR TARGET127        ; Backward relative jump (offset = 0 - (127+2) = -129)
      HALT
`;

    const result127Back = this.assembler.assemble(sourceCode127Back);
    this.assert(
      !result127Back.success,
      "Backward branch with 127 NOPs should fail (offset -129)",
      result127Back.success
        ? "Expected failure but got success"
        : "Correctly failed as expected"
    );

    // Test edge case: exactly at the limit
    const exactLimitForward =
      `ORG 32768
      START:
        JR TARGET126\n`+
      " NOP\n".repeat(126) +`
      TARGET126:
        HALT`;

    this.assertAssembles(exactLimitForward, "Forward branch at exact limit (126 NOPs) should succeed");

    // Test simple JR to skip 1 NOP
    const simpleSkipTest = `
      ORG 32768
      START:
          JR SKIP          ; Jump over the NOP to SKIP label
          NOP              ; This should be skipped
      SKIP:
          HALT             ; Jump lands here`;

    const resultSimpleSkip = this.assertAssembles(simpleSkipTest, "JR SKIP should jump over 1 NOP instruction");

    // Verify the generated bytecode is correct
    if (resultSimpleSkip.success) {
      // JR instruction is 2 bytes, NOP is 1 byte, so SKIP is at address 32768+3
      // JR from 32768 to 32771: offset = 32771 - (32768 + 2) = 1
      // Expected: JR rel = [0x18, 0x01], NOP = [0x00], HALT = [0x76]
      const expectedBytes = [0x18, 0x01, 0x00, 0x76];
      const actualBytes = this.getMachineCodeFromInstructions(
        resultSimpleSkip.instructionDetails
      );

      this.assert(
        this.arraysEqual(actualBytes, expectedBytes),
        "JR SKIP generates correct bytecode [0x18, 0x01, 0x00, 0x76]",
        `Expected: [${expectedBytes.join(", ")}], Got: [${actualBytes.join(
          ", "
        )}]`
      );
    }
  }

  // Test multiple ORG directives functionality
  testMultipleOrg() {
    this.sinks.log("\nTesting Multiple ORG Directives");

    // Test 0 ORG directives - default address 0
    const noOrgProgram =
      `; No ORG directive
      NOP
      LD A, 42
      HALT`;

    const result0 = this.assertAssembles(noOrgProgram, "Program with 0 ORG directives assembles successfully");
    this.assert(
      result0.loadAddress === 0,
      "Default load address is 0 when no ORG"
    );
    this.assertLineAddresses(result0, [
      [1, 0, "First instruction starts at address 0"],
      [2, 1, "Second instruction at address 1"],
      [3, 3, "Third instruction at address 3"],
    ]);

    // Test 1 ORG directive
    const oneOrgProgram =
    `; One ORG directive
      ORG 1000H
    START:
      LD A, 55H
      NOP
      HALT`;

    const result1 = this.assertAssembles(oneOrgProgram, "Program with 1 ORG directive assembles successfully");
    this.assert(
      result1.loadAddress === 0x1000,
      "Load address is 0x1000 with ORG 1000H"
    );
    this.assertLineAddresses(result1, [
      [1, 0x1000, "ORG line at address 0x1000"],
      [2, 0x1000, "Label at address 0x1000"],
      [3, 0x1000, "First instruction at address 0x1000"],
      [4, 0x1002, "Second instruction at address 0x1002"],
      [5, 0x1003, "Third instruction at address 0x1003"],
    ]);

    // Test 2 ORG directives - multiple memory segments
    const twoOrgProgram =
    `; Two ORG directives
      ORG 1000H
      MAIN:
          LD A, 42H
          NOP

      ORG 2000H
      SUBROUTINE:
          LD B, 55H
          RET

      ORG 1002H
          JP SUBROUTINE`;

    const result2 = this.assertAssembles(twoOrgProgram, "Program with 2 ORG directives assembles successfully");
    this.assert(
      result2.loadAddress === 0x1000,
      "Load address is first ORG address 0x1000"
    );

    // Check first segment (ORG 1000H)
    this.assertLineAddresses(result2, [
      [1, 0x1000, "First ORG at address 0x1000"],
      [2, 0x1000, "MAIN label at address 0x1000"],
      [3, 0x1000, "LD A, 42H at address 0x1000"],
      [4, 0x1002, "NOP at address 0x1002"],
    ]);

    // Check second segment (ORG 2000H)
    this.assertLineAddresses(result2, [
      [6, 0x2000, "Second ORG at address 0x2000"],
      [7, 0x2000, "SUBROUTINE label at address 0x2000"],
      [8, 0x2000, "LD B, 55H at address 0x2000"],
      [9, 0x2002, "RET at address 0x2002"],
    ]);

    // Check third segment (ORG 1002H)
    this.assertLineAddresses(result2, [
      [11, 0x1002, "Third ORG at address 0x1002"],
      [12, 0x1002, "JP SUBROUTINE at address 0x1002"],
    ]);

    // Verify machine code contains bytes for all segments
    const machineCodeBytes = this.getMachineCodeFromInstructions(
      result2.instructionDetails
    );
    this.assert(
      machineCodeBytes.length > 0,
      "Machine code generated for multiple ORG program"
    );

    // Test that instruction details contain opcodes for each instruction
    const mainLdInstruction = result2.instructionDetails[3]; // LD A, 42H
    this.assert(
      mainLdInstruction.opcodes.length === 2,
      "LD A, 42H generates 2 opcodes"
    );
    this.assert(
      mainLdInstruction.opcodes[0] === 0x3e,
      "LD A, 42H first opcode is 0x3E"
    );
    this.assert(
      mainLdInstruction.opcodes[1] === 0x42,
      "LD A, 42H second opcode is 0x42"
    );

    const nopInstruction = result2.instructionDetails[4]; // NOP
    this.assert(nopInstruction.opcodes.length === 1, "NOP generates 1 opcode");
    this.assert(nopInstruction.opcodes[0] === 0x00, "NOP opcode is 0x00");

    const jumpInstruction = result2.instructionDetails[12]; // JP SUBROUTINE
    this.assert(
      jumpInstruction.opcodes.length === 3,
      "JP SUBROUTINE generates 3 opcodes"
    );
    this.assert(jumpInstruction.opcodes[0] === 0xc3, "JP first opcode is 0xC3");
    this.assert(
      jumpInstruction.opcodes[1] === 0x00,
      "JP address low byte is 0x00 (0x2000 & 0xFF)"
    );
    this.assert(
      jumpInstruction.opcodes[2] === 0x20,
      "JP address high byte is 0x20 (0x2000 >> 8)"
    );
  }
}

// Export for use in other modules (Node.js environment)
if (typeof module !== "undefined" && module.exports) {
  module.exports = Z80AssemblerTestClass;
}

// Also make available as global for browser use
if (typeof window !== "undefined") {
  window.Z80AssemblerTestClass = Z80AssemblerTestClass;
}
