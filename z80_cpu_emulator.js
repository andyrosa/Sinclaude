// Z80 CPU Emulator
// Browser provides memory, all registers, and step count. Emulator executes instructions
//
// The instruction set is defined by the decoders in executeInstruction, executeCBInstruction,
// executeExtendedInstruction and executeIndexInstruction;
// the assembler's definitions table (z80_assembler.js) lists what can be assembled.

// The 8-bit registers live in a Uint8Array laid out in the order the opcode register
// field names them, so a register operand is an array index: no switch, no lookup.
// Index 6 is unused: that field value means (HL). Stores are reduced modulo 256 by the
// typed array itself.
const REG_B = 0;
const REG_C = 1;
const REG_D = 2;
const REG_E = 3;
const REG_H = 4;
const REG_L = 5;
const REGISTER_FIELD_HL_INDIRECT = 6;
const REG_A = 7;
// The index registers follow, high byte first
const REG_IXH = 8;
const REG_IYH = 10;
const REGISTER_FILE_SIZE = 12;

// Interrupt modes 0 and 1 both call this address: in mode 0 the CPU executes the byte on the
// data bus, and no device drives the bus, so it reads FF, which is RST 38H
const INTERRUPT_HANDLER_ADDRESS = 0x38;
const UNDRIVEN_DATA_BUS = 0xFF;

// Flag register (F) bits. Bits 3 and 5 have no documented meaning and read as 0 here.
const FLAG_S = 0x80;  // sign: bit 7 of the result
const FLAG_Z = 0x40;  // zero
const FLAG_H = 0x10;  // half-carry: carry out of bit 3, used by DAA
const FLAG_PV = 0x04; // parity (even) after logic operations, signed overflow after arithmetic
const FLAG_N = 0x02;  // the last operation was a subtraction, used by DAA
const FLAG_C = 0x01;  // carry

const EVEN_PARITY = Array.from({ length: 256 }, (_, value) => {
    let even = true;
    for (let bits = value; bits !== 0; bits &= bits - 1) even = !even;
    return even;
});

// Reading the clock costs about as much as dozens of emulated instructions, so a deadline
// is checked once per this many instructions (a power of two, tested with a bit mask) ...
const DEADLINE_CHECK_INSTRUCTIONS = 256;
// ... or this many LDIR bytes, because one LDIR instruction can copy 64K
const DEADLINE_CHECK_BLOCK_BYTES = 4096;

class Z80CPU {
    constructor() {
        this.regs = new Uint8Array(REGISTER_FILE_SIZE);
        this.shadowRegs = new Uint8Array(6);
        // Use reset to initialize to avoid code duplication
        this.reset();
    }

    // Reset CPU to initial state
    reset() {
        this.regs.fill(0);
        this.shadowRegs.fill(0);
        this.PC = 0;
        this.SP = 0xFFFF;
        this.flagByte = 0;
        this.shadowA = 0;
        this.shadowF = 0;
        this.resetInterrupts();
        // R: opcode fetches advance the low 7 bits; bit 7 changes only through LD R,A
        this.refreshCounter = 0;
        this.refreshBit7 = 0;
        this.blockBytesSinceClockRead = 0;
    }

    // A program that starts must not receive interrupts that its predecessor enabled
    resetInterrupts() {
        this.interruptVector = 0;
        this.interruptMode = 0;
        this.interruptsEnabled = false;      // IFF1
        this.savedInterruptsEnabled = false; // IFF2
        this.interruptsHeldForOneInstruction = false; // after EI and after an ignored prefix
        this.interruptPending = false;
        this.halted = false;
    }

    // A device calls this to raise a maskable interrupt. The request stays pending until the
    // program enables interrupts; further requests before then merge into it.
    requestInterrupt() {
        this.interruptPending = true;
    }

    // HALT with interrupts enabled waits for the next interrupt; without them it ends the program
    get waitingForInterrupt() {
        return this.halted && this.interruptsEnabled;
    }

    acceptInterrupt() {
        this.interruptPending = false;
        this.interruptsEnabled = this.savedInterruptsEnabled = false;
        this.advanceRefresh(1);
        this.pushWord(this.PC);
        this.PC = this.interruptMode === 2
            ? this.readWordFromMemory(this.memory, this.bytesToWord(UNDRIVEN_DATA_BUS, this.interruptVector))
            : INTERRUPT_HANDLER_ADDRESS;
    }

    // Register snapshot for callers outside the emulator (display, tests)
    get registers() {
        return {
            A: this.regs[REG_A], B: this.regs[REG_B], C: this.regs[REG_C], D: this.regs[REG_D],
            E: this.regs[REG_E], H: this.regs[REG_H], L: this.regs[REG_L],
            PC: this.PC, SP: this.SP, IX: this.getPair(REG_IXH), IY: this.getPair(REG_IYH),
            I: this.interruptVector, R: this.refreshRegister,
            F: Z80CPU.decodeFlags(this.flagByte)
        };
    }

    get shadowRegisters() {
        return {
            B: this.shadowRegs[REG_B], C: this.shadowRegs[REG_C],
            D: this.shadowRegs[REG_D], E: this.shadowRegs[REG_E],
            H: this.shadowRegs[REG_H], L: this.shadowRegs[REG_L],
            A: this.shadowA,
            F: Z80CPU.decodeFlags(this.shadowF)
        };
    }

    static decodeFlags(flagByte) {
        return {
            S: (flagByte & FLAG_S) !== 0, Z: (flagByte & FLAG_Z) !== 0, H: (flagByte & FLAG_H) !== 0,
            PV: (flagByte & FLAG_PV) !== 0, N: (flagByte & FLAG_N) !== 0, C: (flagByte & FLAG_C) !== 0
        };
    }

    // The F register, assembled from the separately stored flags
    get flagByte() {
        return (this.flagS ? FLAG_S : 0) | (this.flagZ ? FLAG_Z : 0) | (this.flagH ? FLAG_H : 0)
            | (this.flagPV ? FLAG_PV : 0) | (this.flagN ? FLAG_N : 0) | (this.flagC ? FLAG_C : 0);
    }

    set flagByte(value) {
        this.flagS = (value & FLAG_S) !== 0;
        this.flagZ = (value & FLAG_Z) !== 0;
        this.flagH = (value & FLAG_H) !== 0;
        this.flagPV = (value & FLAG_PV) !== 0;
        this.flagN = (value & FLAG_N) !== 0;
        this.flagC = (value & FLAG_C) !== 0;
    }

    get refreshRegister() {
        return this.refreshBit7 | this.refreshCounter;
    }

    // Each opcode byte fetched, prefixes included, advances R
    advanceRefresh(fetches) {
        this.refreshCounter = (this.refreshCounter + fetches) & 0x7F;
    }

    setFlags(zero, carry) {
        this.flagZ = zero;
        this.flagC = carry;
    }

    // Set CPU program counter and optionally stack pointer
    set(pc, sp = null) {
        this.PC = this.adjustFFFF(pc);
        if (sp !== null) {
            this.SP = this.adjustFFFF(sp);
        }
    }

    // Combine two bytes into a 16-bit word
    bytesToWord(lsb, msb) {
        return lsb | (msb << 8);
    }

    /**
     * Executes Z80 instructions for the specified number of steps
     * @param {Uint8Array} memory - System memory array (64KB for Z80)
     * @param {Uint8Array} iomap - I/O port map for IN/OUT instructions (256 ports)
     * @param {number} steps - Maximum number of instructions to execute
     * @param {number} deadline - Optional performance.now() deadline for interactive execution
     * @returns {Object} Execution result
     * @returns {number} returns.instructionsExecuted - Actual instructions completed
     * @returns {boolean} returns.halted - Whether CPU halted (HLT instruction)
     * @returns {Object} returns.registers - Final CPU register state
     * @returns {string|null} returns.error - Error message if execution failed
     */
    executeSteps(memory, iomap, steps, deadline = Infinity) {
        let instructionsExecuted = 0;
        let error = null;

        // Execution continues after a HALT, unless the HALT is still waiting for its interrupt
        this.halted = this.waitingForInterrupt && !this.interruptPending;
        this.blockBytesSinceClockRead = 0;

        // Store memory and iomap references for helper functions
        this.memory = memory;
        this.iomap = iomap;

        for (let i = 0; i < steps && !this.halted && !error; i++) {
            // Unbudgeted tests and benchmarks retain their step count.
            if (deadline !== Infinity && ((i & (DEADLINE_CHECK_INSTRUCTIONS - 1)) === 0
                || this.blockBytesSinceClockRead >= DEADLINE_CHECK_BLOCK_BYTES)) {
                this.blockBytesSinceClockRead = 0;
                if (performance.now() >= deadline) break;
            }
            // The instruction after EI runs first, so that EI, RET leaves a handler before the next one starts.
            // Accepting takes a step of its own, so that Step shows the arrival at the handler.
            if (this.interruptPending && this.interruptsEnabled && !this.interruptsHeldForOneInstruction) {
                this.acceptInterrupt();
                continue;
            }
            this.interruptsHeldForOneInstruction = false;
            const instructionAddress = this.PC;
            try {
                error = this.executeInstruction();
                if (error !== null) {
                    this.PC = instructionAddress;
                    break;
                }
                instructionsExecuted++;
            } catch (e) {
                this.PC = instructionAddress;
                error = `CPU Exception: ${e.message}`;
                break;
            }
        }

        return {
            instructionsExecuted,
            halted: this.halted,
            registers: this.registers,
            shadowRegisters: this.shadowRegisters,
            error
        };
    }

    // Basic CPU primitive: fetch byte from memory at PC and increment PC
    fetchByte() {
        const byte = this.memory[this.PC];
        this.PC = this.adjustFFFF(this.PC + 1);
        return byte;
    }

    // Fetch 16-bit word (LSB first, then MSB) from memory at PC
    fetchWord() {
        const lsb = this.fetchByte();
        const msb = this.fetchByte();
        return this.bytesToWord(lsb, msb);
    }

    // Pop 16-bit word from stack and set PC
    popPC() {
        this.PC = this.popWord();
    }

    // Pop 16-bit word from stack (LSB at SP, MSB at SP+1)
    popWord() {
        const lsb = this.memory[this.SP];
        this.SP = this.adjustFFFF(this.SP + 1);
        const msb = this.memory[this.SP];
        this.SP = this.adjustFFFF(this.SP + 1);
        return this.bytesToWord(lsb, msb);
    }

    // Push 16-bit word to stack (MSB first so LSB ends up at the lower address)
    pushWord(word) {
        this.SP = this.adjustFFFF(this.SP - 1);
        this.memory[this.SP] = word >> 8;
        this.SP = this.adjustFFFF(this.SP - 1);
        this.memory[this.SP] = word;
    }

    // Helper functions to adjust register values with proper overflow/underflow handling
    adjustFF(value) {
        return value & 0xFF;
    }

    adjustFFFF(value) {
        return value & 0xFFFF;
    }

    // Memory reading helper that doesn't modify state
    readWordFromMemory(memory, address) {
        const lsb = memory[address];
        const msb = memory[this.adjustFFFF(address + 1)];
        return this.bytesToWord(lsb, msb);
    }

    // Carry flag as an arithmetic operand (ADC, SBC, RL, RR)
    carryIn() {
        return this.flagC ? 1 : 0;
    }

    // ADD, ADC: returns the sum
    addBytes(left, right, carry) {
        const sum = left + right + carry;
        const result = sum & 0xFF;
        this.flagS = result > 0x7F;
        this.flagZ = result === 0;
        this.flagH = ((left ^ right ^ sum) & 0x10) !== 0;
        this.flagPV = ((left ^ sum) & (right ^ sum) & 0x80) !== 0;
        this.flagN = false;
        this.flagC = sum > 0xFF;
        return result;
    }

    // SUB, SBC, CP, NEG: returns the difference
    subtractBytes(left, right, carry) {
        const difference = left - right - carry;
        const result = difference & 0xFF;
        this.flagS = result > 0x7F;
        this.flagZ = result === 0;
        this.flagH = ((left ^ right ^ difference) & 0x10) !== 0;
        this.flagPV = ((left ^ right) & (left ^ difference) & 0x80) !== 0;
        this.flagN = true;
        this.flagC = difference < 0;
        return result;
    }

    // S, Z and even parity of a result, with H and N clear: rotates, shifts, IN, RLD, OR, XOR
    setResultFlags(result) {
        this.flagS = result > 0x7F;
        this.flagZ = result === 0;
        this.flagH = false;
        this.flagPV = EVEN_PARITY[result];
        this.flagN = false;
    }

    // AND, XOR, OR: only AND sets H
    storeLogicResult(result, halfCarry) {
        this.regs[REG_A] = result;
        this.setResultFlags(result);
        this.flagH = halfCarry;
        this.flagC = false;
    }

    increment(value) {
        const result = (value + 1) & 0xFF;
        this.flagS = result > 0x7F;
        this.flagZ = result === 0;
        this.flagH = (result & 0x0F) === 0;
        this.flagPV = result === 0x80;
        this.flagN = false;
        return result;
    }

    decrement(value) {
        const result = (value - 1) & 0xFF;
        this.flagS = result > 0x7F;
        this.flagZ = result === 0;
        this.flagH = (result & 0x0F) === 0x0F;
        this.flagPV = result === 0x7F;
        this.flagN = true;
        return result;
    }

    // ADD HL/IX/IY,rr leaves S, Z and P/V unchanged
    addWords(left, right) {
        const sum = left + right;
        this.flagH = ((left ^ right ^ sum) & 0x1000) !== 0;
        this.flagN = false;
        this.flagC = sum > 0xFFFF;
        return sum & 0xFFFF;
    }

    // ADC HL,rr and SBC HL,rr set every flag from the 16-bit result
    addWordsWithCarry(left, right) {
        const sum = left + right + this.carryIn();
        this.flagPV = ((left ^ sum) & (right ^ sum) & 0x8000) !== 0;
        return this.setWordResultFlags(left, right, sum, false);
    }

    subtractWordsWithCarry(left, right) {
        const difference = left - right - this.carryIn();
        this.flagPV = ((left ^ right) & (left ^ difference) & 0x8000) !== 0;
        return this.setWordResultFlags(left, right, difference, true);
    }

    setWordResultFlags(left, right, unwrapped, isSubtraction) {
        const result = unwrapped & 0xFFFF;
        this.flagS = result > 0x7FFF;
        this.flagZ = result === 0;
        this.flagH = ((left ^ right ^ unwrapped) & 0x1000) !== 0;
        this.flagN = isSubtraction;
        this.flagC = unwrapped !== result;
        return result;
    }

    // DAA: corrects A to two decimal digits after adding or subtracting decimal bytes
    decimalAdjust() {
        const accumulator = this.regs[REG_A];
        let correction = 0;
        if (this.flagH || (accumulator & 0x0F) > 9) correction |= 0x06;
        if (this.flagC || accumulator > 0x99) {
            correction |= 0x60;
            this.flagC = true;
        }
        const result = (this.flagN ? accumulator - correction : accumulator + correction) & 0xFF;
        this.regs[REG_A] = result;
        this.flagS = result > 0x7F;
        this.flagZ = result === 0;
        this.flagH = ((accumulator ^ result) & 0x10) !== 0;
        this.flagPV = EVEN_PARITY[result];
    }

    // Register pair access
    getHL() {
        return this.bytesToWord(this.regs[REG_L], this.regs[REG_H]);
    }

    getBC() {
        return this.bytesToWord(this.regs[REG_C], this.regs[REG_B]);
    }

    getDE() {
        return this.bytesToWord(this.regs[REG_E], this.regs[REG_D]);
    }

    setHL(value) {
        this.regs[REG_H] = value >> 8;
        this.regs[REG_L] = value;
    }

    setBC(value) {
        this.regs[REG_B] = value >> 8;
        this.regs[REG_C] = value;
    }

    setDE(value) {
        this.regs[REG_D] = value >> 8;
        this.regs[REG_E] = value;
    }

    // Any pair by the file position of its high byte: BC, DE, HL, IX or IY
    getPair(highRegister) {
        return this.bytesToWord(this.regs[highRegister + 1], this.regs[highRegister]);
    }

    setPair(highRegister, value) {
        this.regs[highRegister] = value >> 8;
        this.regs[highRegister + 1] = value;
    }

    // The register pair field of an opcode: 0=BC 1=DE 2=HL 3=SP
    readRegister16(field) {
        return field === 3 ? this.SP : this.getPair(field * 2);
    }

    writeRegister16(field, value) {
        if (field === 3) {
            this.SP = value;
        } else {
            this.setPair(field * 2, value);
        }
    }

    writeWordToMemory(address, value) {
        this.memory[address] = value;
        this.memory[this.adjustFFFF(address + 1)] = value >> 8;
    }

    exchangeStackTop(highRegister) {
        const stackTop = this.readWordFromMemory(this.memory, this.SP);
        this.writeWordToMemory(this.SP, this.getPair(highRegister));
        this.setPair(highRegister, stackTop);
    }

    // The 8-bit register field of an opcode: 0=B 1=C 2=D 3=E 4=H 5=L 6=(HL) 7=A
    readRegister8(field) {
        if (field === REGISTER_FIELD_HL_INDIRECT) {
            return this.memory[this.getHL()];
        }
        return this.regs[field];
    }

    writeRegister8(field, value) {
        if (field === REGISTER_FIELD_HL_INDIRECT) {
            this.memory[this.getHL()] = value;
        } else {
            this.regs[field] = value;
        }
    }

    // 8-bit ALU group, operation from bits 3-5 of the opcode:
    // 0=ADD 1=ADC 2=SUB 3=SBC 4=AND 5=XOR 6=OR 7=CP
    aluOperation(operation, value) {
        const accumulator = this.regs[REG_A];
        switch (operation) {
            case 0: this.regs[REG_A] = this.addBytes(accumulator, value, 0); break;
            case 1: this.regs[REG_A] = this.addBytes(accumulator, value, this.carryIn()); break;
            case 2: this.regs[REG_A] = this.subtractBytes(accumulator, value, 0); break;
            case 3: this.regs[REG_A] = this.subtractBytes(accumulator, value, this.carryIn()); break;
            case 4: this.storeLogicResult(accumulator & value, true); break;
            case 5: this.storeLogicResult(accumulator ^ value, false); break;
            case 6: this.storeLogicResult(accumulator | value, false); break;
            default: this.subtractBytes(accumulator, value, 0); break;
        }
    }

    // Push current PC to stack and jump to target address
    callAddress(targetAddress) {
        this.pushWord(this.PC);
        this.PC = targetAddress;
    }

    // Convert signed byte (0-255) to signed offset (-128 to 127)
    toSignedByte(byte) {
        return (byte > 127) ? byte - 256 : byte;
    }

    // Conditional control flow. The operand is always fetched so PC advances
    // past the instruction whether or not the branch is taken.
    jumpRelativeIf(condition) {
        const displacement = this.toSignedByte(this.fetchByte());
        if (condition) this.PC = this.adjustFFFF(this.PC + displacement);
    }

    jumpIf(condition) {
        const address = this.fetchWord();
        if (condition) this.PC = address;
    }

    callIf(condition) {
        const address = this.fetchWord();
        if (condition) this.callAddress(address);
    }

    returnIf(condition) {
        if (condition) this.popPC();
    }

    // Executes one Z80 instruction; returns null on success or an error string
    executeInstruction() {
        const memory = this.memory;
        const regs = this.regs;
        const instructionAddress = this.PC;
        const opcode = this.fetchByte();
        this.refreshCounter = (this.refreshCounter + 1) & 0x7F;

        // Groups with a regular encoding are decoded from the opcode's bit fields:
        // bits 0-2 and 3-5 name 8-bit registers (see readRegister8)
        const sourceField = opcode & 7;
        const destinationField = (opcode >> 3) & 7;

        if ((opcode & 0xC0) === 0x40 && opcode !== 0x76) { // LD r,r' (0x76 is HALT)
            this.writeRegister8(destinationField, this.readRegister8(sourceField));
            return null;
        }
        if ((opcode & 0xC0) === 0x80) { // ADD/ADC/SUB/SBC/AND/XOR/OR/CP A,r
            this.aluOperation(destinationField, this.readRegister8(sourceField));
            return null;
        }
        switch (opcode & 0xC7) {
            case 0x04: // INC r
                this.writeRegister8(destinationField, this.increment(this.readRegister8(destinationField)));
                return null;
            case 0x05: // DEC r
                this.writeRegister8(destinationField, this.decrement(this.readRegister8(destinationField)));
                return null;
            case 0x06: // LD r,n
                this.writeRegister8(destinationField, this.fetchByte());
                return null;
            case 0xC6: // ADD/ADC/SUB/SBC/AND/XOR/OR/CP A,n
                this.aluOperation(destinationField, this.fetchByte());
                return null;
            case 0xC7: // RST: a one-byte CALL to address 0, 8, 10H ... 38H
                this.callAddress(opcode & 0x38);
                return null;
        }

        switch(opcode) {
            case 0x00: // NOP
                // No operation - just continue
                break;
            case 0x08: // EX AF, AF'
                // Exchange AF with shadow AF'
                const tempA = regs[REG_A];
                const tempF = this.flagByte;
                regs[REG_A] = this.shadowA;
                this.flagByte = this.shadowF;
                this.shadowA = tempA;
                this.shadowF = tempF;
                break;
            case 0x07: // RLCA
                // Rotate Left Circular Accumulator
                const bit7 = (regs[REG_A] & 0x80) >> 7;
                regs[REG_A] = (regs[REG_A] << 1) | bit7;
                this.flagC = bit7 !== 0;
                this.flagH = this.flagN = false;
                break;
            case 0x0F: // RRCA
                // Rotate Right Circular Accumulator
                const bit0 = regs[REG_A] & 0x01;
                regs[REG_A] = (regs[REG_A] >> 1) | (bit0 << 7);
                this.flagC = bit0 !== 0;
                this.flagH = this.flagN = false;
                break;
            case 0x17: // RLA
                // Rotate Left Accumulator through carry
                const oldCarry = this.carryIn();
                const newCarry = (regs[REG_A] & 0x80) !== 0;
                regs[REG_A] = (regs[REG_A] << 1) | oldCarry;
                this.flagC = newCarry;
                this.flagH = this.flagN = false;
                break;
            case 0x1F: // RRA
                // Rotate Right Accumulator through carry
                const oldCarryRRA = this.carryIn() << 7;
                const newCarryRRA = (regs[REG_A] & 0x01) !== 0;
                regs[REG_A] = (regs[REG_A] >> 1) | oldCarryRRA;
                this.flagC = newCarryRRA;
                this.flagH = this.flagN = false;
                break;
            case 0x37: // SCF - Set Carry Flag
                this.flagC = true;
                this.flagH = this.flagN = false;
                break;
            case 0x3F: // CCF - Complement Carry Flag
                this.flagH = this.flagC;
                this.flagN = false;
                this.flagC = !this.flagC;
                break;
            case 0x2F: // CPL - Complement accumulator
                regs[REG_A] = ~regs[REG_A];
                this.flagH = this.flagN = true;
                break;
            case 0x27: // DAA
                this.decimalAdjust();
                break;
            case 0x76: // HALT
                // Halt execution
                this.halted = true;
                break;
            case 0x32: // LD (nn), A
                memory[this.fetchWord()] = regs[REG_A];
                break;
            case 0x3A: // LD A, (nn)
                regs[REG_A] = memory[this.fetchWord()];
                break;
            case 0xCD: // CALL nn
                this.callAddress(this.fetchWord());
                break;
            case 0xC9: // RET
                this.popPC();
                break;
            case 0xC0: // RET NZ
                this.returnIf(!this.flagZ);
                break;
            case 0xC8: // RET Z
                this.returnIf(this.flagZ);
                break;
            case 0xD0: // RET NC
                this.returnIf(!this.flagC);
                break;
            case 0xD8: // RET C
                this.returnIf(this.flagC);
                break;
            case 0xE0: // RET PO (parity odd, or no overflow)
                this.returnIf(!this.flagPV);
                break;
            case 0xE8: // RET PE (parity even, or overflow)
                this.returnIf(this.flagPV);
                break;
            case 0xF0: // RET P (plus)
                this.returnIf(!this.flagS);
                break;
            case 0xF8: // RET M (minus)
                this.returnIf(this.flagS);
                break;
            case 0x18: // JR n
                this.jumpRelativeIf(true);
                break;
            case 0x21: // LD HL, nn
                this.setHL(this.fetchWord());
                break;
            case 0x22: // LD (nn), HL
                this.writeWordToMemory(this.fetchWord(), this.getHL());
                break;
            case 0x2A: // LD HL, (nn)
                this.setHL(this.readWordFromMemory(memory, this.fetchWord()));
                break;
            case 0x0A: // LD A, (BC)
                regs[REG_A] = memory[this.getBC()];
                break;
            case 0x1A: // LD A, (DE)
                regs[REG_A] = memory[this.getDE()];
                break;
            case 0xEB: // EX DE, HL
                const temp_D = regs[REG_D];
                const temp_E = regs[REG_E];
                regs[REG_D] = regs[REG_H];
                regs[REG_E] = regs[REG_L];
                regs[REG_H] = temp_D;
                regs[REG_L] = temp_E;
                break;
            case 0xD9: // EXX: AF is independent of the six exchanged registers.
                for (let i = 0; i < 6; i++) {
                    const value = regs[i];
                    regs[i] = this.shadowRegs[i];
                    this.shadowRegs[i] = value;
                }
                break;
            case 0xE3: // EX (SP), HL
                this.exchangeStackTop(REG_H);
                break;
            case 0x31: // LD SP, nn
                this.SP = this.fetchWord();
                break;
            case 0xF9: // LD SP, HL
                this.SP = this.getHL();
                break;
            case 0x01: // LD BC, nn
                this.setBC(this.fetchWord());
                break;
            case 0x02: // LD (BC), A
                memory[this.getBC()] = regs[REG_A];
                break;
            case 0x11: // LD DE, nn
                this.setDE(this.fetchWord());
                break;
            case 0x12: // LD (DE), A
                memory[this.getDE()] = regs[REG_A];
                break;

            // 16-bit arithmetic
            case 0x23: // INC HL
                this.setHL(this.getHL() + 1);
                break;
            case 0x33: // INC SP
                this.SP = this.adjustFFFF(this.SP + 1);
                break;
            case 0x03: // INC BC
                this.setBC(this.getBC() + 1);
                break;
            case 0x13: // INC DE
                this.setDE(this.getDE() + 1);
                break;
            case 0x0B: // DEC BC
                this.setBC(this.getBC() - 1);
                break;
            case 0x1B: // DEC DE
                this.setDE(this.getDE() - 1);
                break;
            case 0x2B: // DEC HL
                this.setHL(this.getHL() - 1);
                break;
            case 0x3B: // DEC SP
                this.SP = this.adjustFFFF(this.SP - 1);
                break;
            case 0x09: // ADD HL, BC
                this.setHL(this.addWords(this.getHL(), this.getBC()));
                break;
            case 0x19: // ADD HL, DE
                this.setHL(this.addWords(this.getHL(), this.getDE()));
                break;
            case 0x29: // ADD HL, HL
                this.setHL(this.addWords(this.getHL(), this.getHL()));
                break;
            case 0x39: // ADD HL, SP
                this.setHL(this.addWords(this.getHL(), this.SP));
                break;

            // I/O
            case 0xD3: // OUT (n), A
                const outPort = this.fetchByte();
                this.OutPort(outPort, regs[REG_A]);
                break;
            case 0xDB: // IN A, (n)
                const inPort = this.fetchByte();
                regs[REG_A] = this.InPort(inPort);
                break;

            // Interrupt enable state
            case 0xF3: // DI
                this.interruptsEnabled = this.savedInterruptsEnabled = false;
                break;
            case 0xFB: // EI
                this.interruptsEnabled = this.savedInterruptsEnabled = true;
                this.interruptsHeldForOneInstruction = true;
                break;

            // Conditional jumps
            case 0x28: // JR Z, n
                this.jumpRelativeIf(this.flagZ);
                break;
            case 0x20: // JR NZ, n
                this.jumpRelativeIf(!this.flagZ);
                break;
            case 0x38: // JR C, n
                this.jumpRelativeIf(this.flagC);
                break;
            case 0x30: // JR NC, n
                this.jumpRelativeIf(!this.flagC);
                break;
            case 0x10: // DJNZ n
                regs[REG_B] = regs[REG_B] - 1;
                this.jumpRelativeIf(regs[REG_B] !== 0);
                break;
            case 0xCA: // JP Z, nn
                this.jumpIf(this.flagZ);
                break;
            case 0xC2: // JP NZ, nn
                this.jumpIf(!this.flagZ);
                break;
            case 0xDA: // JP C, nn
                this.jumpIf(this.flagC);
                break;
            case 0xD2: // JP NC, nn
                this.jumpIf(!this.flagC);
                break;
            case 0xE2: // JP PO, nn
                this.jumpIf(!this.flagPV);
                break;
            case 0xEA: // JP PE, nn
                this.jumpIf(this.flagPV);
                break;
            case 0xF2: // JP P, nn
                this.jumpIf(!this.flagS);
                break;
            case 0xFA: // JP M, nn
                this.jumpIf(this.flagS);
                break;
            case 0xC3: // JP nn
                this.PC = this.fetchWord();
                break;
            case 0xE9: // JP (HL)
                this.PC = this.getHL();
                break;

            // Conditional CALL instructions
            case 0xC4: // CALL NZ, nn
                this.callIf(!this.flagZ);
                break;
            case 0xCC: // CALL Z, nn
                this.callIf(this.flagZ);
                break;
            case 0xD4: // CALL NC, nn
                this.callIf(!this.flagC);
                break;
            case 0xDC: // CALL C, nn
                this.callIf(this.flagC);
                break;

            case 0xE4: // CALL PO, nn
                this.callIf(!this.flagPV);
                break;
            case 0xEC: // CALL PE, nn
                this.callIf(this.flagPV);
                break;
            case 0xF4: // CALL P, nn
                this.callIf(!this.flagS);
                break;
            case 0xFC: // CALL M, nn
                this.callIf(this.flagS);
                break;

            // Stack operations
            case 0xC5: // PUSH BC
                this.pushWord(this.getBC());
                break;
            case 0xC1: // POP BC
                this.setBC(this.popWord());
                break;
            case 0xD5: // PUSH DE
                this.pushWord(this.getDE());
                break;
            case 0xE5: // PUSH HL
                this.pushWord(this.getHL());
                break;
            case 0xF5: // PUSH AF
                this.pushWord(this.bytesToWord(this.flagByte, regs[REG_A]));
                break;
            case 0xD1: // POP DE
                this.setDE(this.popWord());
                break;
            case 0xE1: // POP HL
                this.setHL(this.popWord());
                break;
            case 0xF1: // POP AF
                const af = this.popWord();
                regs[REG_A] = af >> 8;
                this.flagByte = af;
                break;

            // Prefixed groups
            case 0xCB: // shift and bit instructions
                return this.executeCBInstruction();
            case 0xED:
                return this.executeExtendedInstruction();
            case 0xDD:
                return this.executeIndexInstruction(REG_IXH);
            case 0xFD:
                return this.executeIndexInstruction(REG_IYH);

            default:
                // Return error for unknown instructions
                return `Unknown opcode: 0x${formatHex2(opcode)} at address 0x${formatHex4(instructionAddress)}`;
        }
        return null; // Success - no error
    }

    // CB-prefixed instructions: bits 0-2 of the second byte name the register
    // (see readRegister8). Returns null on success or an error string.
    executeCBInstruction() {
        const cbOpcode = this.fetchByte();
        this.advanceRefresh(1);
        const registerField = cbOpcode & 7;
        const value = this.readRegister8(registerField);
        if ((cbOpcode & 0xC0) === 0x40) {
            this.testBit((cbOpcode >> 3) & 7, value);
            return null;
        }
        this.writeRegister8(registerField, this.shiftOrChangeBit(cbOpcode, value));
        return null;
    }

    // Bits 3-7 of a CB opcode name the operation: 0-7 rotate/shift, 16-23 RES b, 24-31 SET b,
    // with the bit number in bits 3-5. BIT b (8-15) has no result; the callers handle it.
    // One switch on bits 3-7 keeps this a single jump table.
    shiftOrChangeBit(cbOpcode, value) {
        const bit = (cbOpcode >> 3) & 7;
        switch (cbOpcode >> 3) {
            case 0: return this.rotated(value << 1 | value >> 7, value & 0x80);           // RLC
            case 1: return this.rotated(value >> 1 | value << 7, value & 0x01);           // RRC
            case 2: return this.rotated(value << 1 | this.carryIn(), value & 0x80);       // RL
            case 3: return this.rotated(value >> 1 | this.carryIn() << 7, value & 0x01);  // RR
            case 4: return this.rotated(value << 1, value & 0x80);                        // SLA
            case 5: return this.rotated(value >> 1 | value & 0x80, value & 0x01);         // SRA
            case 6: return this.rotated(value << 1 | 1, value & 0x80);                    // SLL (undocumented)
            case 7: return this.rotated(value >> 1, value & 0x01);                        // SRL
            case 16: case 17: case 18: case 19: case 20: case 21: case 22: case 23:
                return this.resetBit(bit, value);
            default:
                return this.setBit(bit, value);
        }
    }

    // Finishes a rotate or shift: wraps to 8 bits and sets every flag
    rotated(unwrapped, bitShiftedOut) {
        const result = unwrapped & 0xFF;
        this.setResultFlags(result);
        this.flagC = bitShiftedOut !== 0;
        return result;
    }

    // S and P/V are documented as unknown; the chip sets them as below
    testBit(bit, value) {
        const isClear = (value & (1 << bit)) === 0;
        this.flagS = bit === 7 && !isClear;
        this.flagZ = isClear;
        this.flagH = true;
        this.flagPV = isClear;
        this.flagN = false;
    }

    // DD- and FD-prefixed instructions: HL becomes IX or IY, and (HL) becomes (IX+d) or (IY+d).
    // H and L become the index register's halves (undocumented), except next to (IX+d).
    // Returns null on success or an error string.
    executeIndexInstruction(indexHigh) {
        const regs = this.regs;
        const memory = this.memory;
        const opcodeAddress = this.PC;
        const opcode = this.fetchByte();
        this.advanceRefresh(1);
        const sourceField = opcode & 7;
        const destinationField = (opcode >> 3) & 7;
        const isMappedRegister = (field) => field === REG_H || field === REG_L;
        const mappedRegister = (field) => isMappedRegister(field) ? indexHigh + field - REG_H : field;
        const group = opcode & 0xC0;

        if (group === 0x40 && opcode !== 0x76) { // LD r,r'
            if (sourceField === REGISTER_FIELD_HL_INDIRECT) {
                regs[destinationField] = memory[this.fetchIndexedAddress(indexHigh)];
                return null;
            }
            if (destinationField === REGISTER_FIELD_HL_INDIRECT) {
                memory[this.fetchIndexedAddress(indexHigh)] = regs[sourceField];
                return null;
            }
            if (isMappedRegister(sourceField) || isMappedRegister(destinationField)) {
                regs[mappedRegister(destinationField)] = regs[mappedRegister(sourceField)];
                return null;
            }
        } else if (group === 0x80) { // ADD/ADC/SUB/SBC/AND/XOR/OR/CP A,r
            if (sourceField === REGISTER_FIELD_HL_INDIRECT) {
                this.aluOperation(destinationField, memory[this.fetchIndexedAddress(indexHigh)]);
                return null;
            }
            if (isMappedRegister(sourceField)) {
                this.aluOperation(destinationField, regs[mappedRegister(sourceField)]);
                return null;
            }
        }

        switch (opcode) {
            case 0x09: case 0x19: case 0x29: case 0x39: { // ADD IX, rr
                const pairField = opcode >> 4;
                const index = this.getPair(indexHigh);
                this.setPair(indexHigh, this.addWords(index, pairField === 2 ? index : this.readRegister16(pairField)));
                break;
            }
            case 0x21: this.setPair(indexHigh, this.fetchWord()); break;                                      // LD IX, nn
            case 0x22: this.writeWordToMemory(this.fetchWord(), this.getPair(indexHigh)); break;              // LD (nn), IX
            case 0x2A: this.setPair(indexHigh, this.readWordFromMemory(memory, this.fetchWord())); break;     // LD IX, (nn)
            case 0x23: this.setPair(indexHigh, this.getPair(indexHigh) + 1); break;                           // INC IX
            case 0x2B: this.setPair(indexHigh, this.getPair(indexHigh) - 1); break;                           // DEC IX
            case 0x24: case 0x2C: { // INC IXH, INC IXL
                const register = mappedRegister(destinationField);
                regs[register] = this.increment(regs[register]);
                break;
            }
            case 0x25: case 0x2D: { // DEC IXH, DEC IXL
                const register = mappedRegister(destinationField);
                regs[register] = this.decrement(regs[register]);
                break;
            }
            case 0x26: case 0x2E: // LD IXH, n and LD IXL, n
                regs[mappedRegister(destinationField)] = this.fetchByte();
                break;
            case 0x34: { // INC (IX+d)
                const address = this.fetchIndexedAddress(indexHigh);
                memory[address] = this.increment(memory[address]);
                break;
            }
            case 0x35: { // DEC (IX+d)
                const address = this.fetchIndexedAddress(indexHigh);
                memory[address] = this.decrement(memory[address]);
                break;
            }
            case 0x36: { // LD (IX+d), n
                const address = this.fetchIndexedAddress(indexHigh);
                memory[address] = this.fetchByte();
                break;
            }
            case 0xCB: { // Shift and bit instructions on (IX+d); the displacement precedes the opcode
                const address = this.fetchIndexedAddress(indexHigh);
                const cbOpcode = this.fetchByte();
                if ((cbOpcode & 0xC0) === 0x40) {
                    this.testBit((cbOpcode >> 3) & 7, memory[address]);
                    break;
                }
                const result = this.shiftOrChangeBit(cbOpcode, memory[address]);
                memory[address] = result;
                // Undocumented: a register field other than (HL) also receives the result
                const copyField = cbOpcode & 7;
                if (copyField !== REGISTER_FIELD_HL_INDIRECT) regs[copyField] = result;
                break;
            }
            case 0xE1: this.setPair(indexHigh, this.popWord()); break;  // POP IX
            case 0xE3: this.exchangeStackTop(indexHigh); break;         // EX (SP), IX
            case 0xE5: this.pushWord(this.getPair(indexHigh)); break;   // PUSH IX
            case 0xE9: this.PC = this.getPair(indexHigh); break;        // JP (IX)
            case 0xF9: this.SP = this.getPair(indexHigh); break;        // LD SP, IX
            default:
                // The prefix does not affect this opcode, so the next step executes the opcode alone and
                // counts its fetch. Executing it here would recurse once per byte of a run of prefixes.
                this.PC = opcodeAddress;
                this.advanceRefresh(-1);
                this.interruptsHeldForOneInstruction = true;
        }
        return null;
    }

    // Reads the displacement byte at PC and returns the address IX+d or IY+d
    fetchIndexedAddress(indexHigh) {
        return this.adjustFFFF(this.getPair(indexHigh) + this.toSignedByte(this.fetchByte()));
    }

    // ED-prefixed instructions; returns null on success or an error string
    executeExtendedInstruction() {
        const regs = this.regs;
        const memory = this.memory;
        const extOpcode = this.fetchByte();
        this.advanceRefresh(1);

        if ((extOpcode & 0xC0) === 0x40) {
            const registerField = (extOpcode >> 3) & 7;
            const pairField = (extOpcode >> 4) & 3;
            switch (extOpcode & 7) {
                case 0: { // IN r, (C); register field 6 sets only the flags
                    const value = this.InPort(regs[REG_C]);
                    this.setResultFlags(value);
                    if (registerField !== REGISTER_FIELD_HL_INDIRECT) regs[registerField] = value;
                    return null;
                }
                case 1: // OUT (C), r; register field 6 writes 0
                    this.OutPort(regs[REG_C], registerField === REGISTER_FIELD_HL_INDIRECT ? 0 : regs[registerField]);
                    return null;
                case 2: // SBC HL, rr and ADC HL, rr
                    this.setHL((extOpcode & 8) === 0
                        ? this.subtractWordsWithCarry(this.getHL(), this.readRegister16(pairField))
                        : this.addWordsWithCarry(this.getHL(), this.readRegister16(pairField)));
                    return null;
                case 3: // LD (nn), rr and LD rr, (nn)
                    if ((extOpcode & 8) === 0) {
                        this.writeWordToMemory(this.fetchWord(), this.readRegister16(pairField));
                    } else {
                        this.writeRegister16(pairField, this.readWordFromMemory(memory, this.fetchWord()));
                    }
                    return null;
                case 4: // NEG
                    regs[REG_A] = this.subtractBytes(0, regs[REG_A], 0);
                    return null;
                case 5: // RETN and RETI
                    this.interruptsEnabled = this.savedInterruptsEnabled;
                    this.popPC();
                    return null;
                case 6: // IM 0, IM 1, IM 2: bits 3-4 are 0 or 1 for mode 0, 2 for mode 1, 3 for mode 2
                    this.interruptMode = Math.max(0, (registerField & 3) - 1);
                    return null;
            }
        }

        switch (extOpcode) {
            case 0x47: // LD I, A
                this.interruptVector = regs[REG_A];
                break;
            case 0x4F: // LD R, A
                this.refreshCounter = regs[REG_A] & 0x7F;
                this.refreshBit7 = regs[REG_A] & 0x80;
                break;
            case 0x57: // LD A, I
                this.loadAWithInterruptFlags(this.interruptVector);
                break;
            case 0x5F: // LD A, R
                this.loadAWithInterruptFlags(this.refreshRegister);
                break;
            case 0x67: { // RRD: rotates the low digit of A and both digits of (HL) right
                const address = this.getHL();
                const value = memory[address];
                memory[address] = (regs[REG_A] << 4) | (value >> 4);
                regs[REG_A] = (regs[REG_A] & 0xF0) | (value & 0x0F);
                this.setResultFlags(regs[REG_A]);
                break;
            }
            case 0x6F: { // RLD: the same digits, left
                const address = this.getHL();
                const value = memory[address];
                memory[address] = (value << 4) | (regs[REG_A] & 0x0F);
                regs[REG_A] = (regs[REG_A] & 0xF0) | (value >> 4);
                this.setResultFlags(regs[REG_A]);
                break;
            }
            case 0xA0: this.blockLoad(1, 1); break;                                   // LDI
            case 0xA8: this.blockLoad(-1, 1); break;                                  // LDD
            // BC decrements before the test, so BC=0 on entry means 65536 transfers
            case 0xB0: this.blockLoad(1, this.getBC() || 65536); break;               // LDIR
            case 0xB8: this.blockLoad(-1, this.getBC() || 65536); break;              // LDDR
            case 0xA1: this.blockCompare(1); break;                                   // CPI
            case 0xA9: this.blockCompare(-1); break;                                  // CPD
            case 0xB1: this.blockCompare(1); this.repeatIf(!this.flagZ && this.flagPV); break;  // CPIR
            case 0xB9: this.blockCompare(-1); this.repeatIf(!this.flagZ && this.flagPV); break; // CPDR
            case 0xA2: this.blockInput(1); break;                                     // INI
            case 0xAA: this.blockInput(-1); break;                                    // IND
            case 0xB2: this.blockInput(1); this.repeatIf(!this.flagZ); break;         // INIR
            case 0xBA: this.blockInput(-1); this.repeatIf(!this.flagZ); break;        // INDR
            case 0xA3: this.blockOutput(1); break;                                    // OUTI
            case 0xAB: this.blockOutput(-1); break;                                   // OUTD
            case 0xB3: this.blockOutput(1); this.repeatIf(!this.flagZ); break;        // OTIR
            case 0xBB: this.blockOutput(-1); this.repeatIf(!this.flagZ); break;       // OTDR
            default:
                return `Unknown extended opcode: 0xED 0x${formatHex2(extOpcode)} at address 0x${formatHex4(this.PC - 2)}`;
        }
        return null;
    }

    loadAWithInterruptFlags(value) {
        this.regs[REG_A] = value;
        this.setResultFlags(value);
        this.flagPV = this.savedInterruptsEnabled;
    }

    // Repeating block instructions step PC back to themselves, so a long one yields to the UI
    repeatIf(condition) {
        if (condition) this.PC = this.adjustFFFF(this.PC - 2);
    }

    // LDI, LDD, LDIR, LDDR: copies byteCount bytes from (HL) to (DE), moving both by step
    blockLoad(step, byteCount) {
        const memory = this.memory;
        let source = this.getHL();
        let destination = this.getDE();
        for (let copied = 0; copied < byteCount; copied++) {
            memory[destination] = memory[source];
            source = this.adjustFFFF(source + step);
            destination = this.adjustFFFF(destination + step);
        }
        const remaining = this.adjustFFFF(this.getBC() - byteCount);
        this.setHL(source);
        this.setDE(destination);
        this.setBC(remaining);
        this.flagH = false;
        this.flagPV = remaining !== 0;
        this.flagN = false;
        this.blockBytesSinceClockRead += byteCount;
        this.advanceRefresh((byteCount - 1) * 2); // each repeat fetches both opcode bytes again
    }

    // CPI, CPD, CPIR, CPDR: like CP (HL), but C is preserved and P/V means BC is not 0
    blockCompare(step) {
        const carry = this.flagC;
        this.subtractBytes(this.regs[REG_A], this.memory[this.getHL()], 0);
        this.setHL(this.getHL() + step);
        this.setBC(this.getBC() - 1);
        this.flagPV = this.getBC() !== 0;
        this.flagC = carry;
    }

    // INI, IND, INIR, INDR: port (C) to (HL), counted by B
    blockInput(step) {
        const value = this.InPort(this.regs[REG_C]);
        this.memory[this.getHL()] = value;
        this.setHL(this.getHL() + step);
        this.finishBlockIO(value, this.adjustFF(this.regs[REG_C] + step));
    }

    // OUTI, OUTD, OTIR, OTDR: (HL) to port (C), counted by B
    blockOutput(step) {
        const value = this.memory[this.getHL()];
        this.OutPort(this.regs[REG_C], value);
        this.setHL(this.getHL() + step);
        this.finishBlockIO(value, this.regs[REG_L]);
    }

    // Only Z and N are documented; the others follow what the chip does, which adds the value
    // to an address byte
    finishBlockIO(value, addressByte) {
        const count = this.adjustFF(this.regs[REG_B] - 1);
        const sum = value + addressByte;
        this.regs[REG_B] = count;
        this.setResultFlags(count);
        this.flagH = this.flagC = sum > 0xFF;
        this.flagPV = EVEN_PARITY[(sum & 7) ^ count];
        this.flagN = (value & 0x80) !== 0;
    }

    // Bit manipulation helper methods
    setBit(bit, value) {
        return value | (1 << bit);
    }

    resetBit(bit, value) {
        return value & (~(1 << bit));
    }

    // I/O Port handling - use stored iomap (named to match Simulator.OutPort/InPort)
    OutPort(port, value) {
      this.iomap[port] = value;
    }

    InPort(port) {
      return this.iomap[port];
    }
}

// Export for Node.js
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Z80CPU;
}

// Also make available as global for browser use
if (typeof window !== "undefined") {
    window.Z80CPU = Z80CPU;
}
