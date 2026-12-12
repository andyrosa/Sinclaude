/**
 * Z80 Assembler grammar specification
 * 
 * The assembler returns:
 * - loadAddress: The starting address where the program should be loaded
 * - instructionDetails: Array with details for each source line (address, source, opcodes)
 * 
 * GRAMMAR SPECIFICATION (EBNF):
 * 
 * program = { line } ;
 * line = [ white_space ] [ statement ] [ comment ] EOL ;
 * statement = [ code_label ] [ directive | instruction ] | constant_def ;
 * 
 * (* Labels *)
 * code_label = identifier ":" ;
 * constant_def = identifier white_space "EQU" white_space arithmetic_expression ;
 * 
 * (* Comments *)
 * comment = ";" { any_character } ;
 * 
 * (* Directives *)
 * directive = org_directive | equ_directive | data_directive | end_directive ;
 * org_directive = "ORG" white_space arithmetic_expression ;
 * equ_directive = "EQU" white_space arithmetic_expression ;
 * data_directive = db_directive | dw_directive | ds_directive ;
 * db_directive = ( "DB" | "DEFB" ) white_space operand_list ;
 * dw_directive = "DEFW" white_space operand_list ;
 * ds_directive = "DEFS" white_space arithmetic_expression [ "," white_space arithmetic_expression ] ;
 * end_directive = "END" ;
 * 
 * (* Instructions *)
 * instruction = mnemonic [ white_space operand_list ] ;
 * mnemonic = identifier ;
 * operand_list = operand { "," white_space operand } ;
 * operand = register | memory_ref | immediate | relative | string_literal ;
 * 
 * (* Registers and Register Pairs *)
 * register = "A" | "B" | "C" | "D" | "E" | "H" | "L" | "BC" | "DE" | "HL" | "SP" | "AF" | "AF'" ;
 * 
 * (* Memory References - Indirect Addressing *)
 * memory_ref = "(" arithmetic_expression ")" | indirect_register ;
 * indirect_register = "(BC)" | "(DE)" | "(HL)" ;
 * 
 * (* Immediate Values *)
 * immediate = arithmetic_expression ;
 * relative = arithmetic_expression ;
 * 
 * (* Arithmetic Expressions - Parentheses here are ONLY for mathematical grouping *)
 * arithmetic_expression = term { ( "+" | "-" ) term } ;
 * term = factor { ( "*" | "/" ) factor } ;
 * factor = "(" arithmetic_expression ")" | atom ;
 * atom = number | symbol | character_literal | function_call ;
 * 
 * (* Numbers *)
 * number = decimal | hexadecimal | binary ;
 * decimal = [ "-" ] digit { digit } ;
 * hexadecimal = "$" hex_digit { hex_digit } | "0x" hex_digit { hex_digit } | hex_digit { hex_digit } "H" ;
 * binary = "%" binary_digit { binary_digit } ;
 * 
 * (* String and Character Literals *)
 * character_literal = "'" ( printable_character | escape_sequence ) "'" ;
 * string_literal = '"' { string_character } '"' ;
 * string_character = printable_character | escape_sequence ;
 * escape_sequence = "\" ( "n" | "t" | "r" | "0" | "\" | "'" | '"' ) ;
 * 
 * (* Function Calls *)
 * function_call = "len" "(" symbol ")" | "chr" "(" arithmetic_expression ")" ;
 * 
 * (* Symbols and Identifiers *)
 * symbol = identifier ;
 * identifier = letter { letter | digit | "_" } ;
 * 
 * - Code labels: LOOP:    (require colon)
 * - Constants:   SIZE EQU 100   (no colon)
 * 
 * PARENTHESES USAGE:
 * - Indirect addressing: LD A, (HL)      ; Load from address in HL
 * - Memory reference:    LD A, ($8000)   ; Load from address $8000  
 * - Memory reference:    LD A, (1+2)     ; Load from address 3
 * - Immediate value:     LD A, (1+2)*3   ; Load immediate value 9
 * - Math grouping:       LD A, 5+(3*2)   ; Load immediate value 11
 * 
 * EXPRESSION EVALUATION:
 * Operators: + - * / () with standard precedence
 * Functions: len(symbol) returns string length, chr(n) returns the numeric byte n
 * 
 * ESCAPE SEQUENCES:
 * \n = newline (10), \t = tab (9), \r = carriage return (13), \0 = null (0)
 * \\ = backslash (92), \' = single quote (39), \" = double quote (34)
 * 
 * EXAMPLES:
 * HELLO: DB "Hello\nWorld\0"     ; String with newline and null terminator
 * NEWLINE: EQU '\n'              ; Character literal with escape sequence  
 * NULLTERM: DB "test", chr(0)    ; String followed by null character
 * TABCHAR: EQU chr(9)            ; Tab character using chr() function
 *
 * The instruction set is the definitions table in _buildInstructionSet.
 */

const assemblerCharset = typeof module !== 'undefined' && module.exports
    ? require('./zx81_charset.js') : ZX81;

class Z80Assembler {
    static MEMORY_SIZE = 65536;
    static EMPTY_LISTING = "No machine code generated.";
    static RELATIVE_MIN = -128;
    static RELATIVE_MAX = 127;
    static DIRECTIVE_OPERANDS = {
        ORG: [1, 1], EQU: [1, 1], DB: [1, Infinity], DEFB: [1, Infinity],
        DEFW: [1, Infinity], DEFS: [1, 2], END: [0, 1],
    };

    static _requireRange(value, min, max, description) {
        if (!Number.isSafeInteger(value) || value < min || value > max) {
            throw new Error(`${description} out of range (${min} to ${max}): ${value}`);
        }
        return value;
    }

    static _validateMemoryRange(address, size) {
        Z80Assembler._requireRange(address, 0, Z80Assembler.MEMORY_SIZE, 'Memory address');
        Z80Assembler._requireRange(size, 0, Z80Assembler.MEMORY_SIZE - address, 'Memory allocation size');
    }

    _advanceAddress(size) {
        Z80Assembler._validateMemoryRange(this.currentAddress, size);
        this.currentAddress += size;
    }

    // --- Constants for operand patterns ---
    static OPERAND = {
        // Immediate values
        IMM8: 'n',      // 8-bit immediate value
        IMM16: 'nn',    // 16-bit immediate value

        // Memory pointers from immediate values
        MEM8: '(n)',    // 8-bit memory address (I/O)
        MEM16: '(nn)',  // 16-bit memory address

        // Relative displacement for JR, DJNZ
        RELATIVE: 'd'
    };

    // Bytes each value-matched ("generic") operand pattern adds to an instruction.
    // A pattern absent from this table is a literal register or condition name.
    static OPERAND_SIZE = {
        [Z80Assembler.OPERAND.IMM8]: 1,
        [Z80Assembler.OPERAND.RELATIVE]: 1,
        [Z80Assembler.OPERAND.MEM8]: 1,
        [Z80Assembler.OPERAND.IMM16]: 2,
        [Z80Assembler.OPERAND.MEM16]: 2,
    };

    static _isGenericOperand(pattern) {
        return Object.prototype.hasOwnProperty.call(Z80Assembler.OPERAND_SIZE, pattern);
    }

    /**
     * Initializes the assembler and builds the instruction lookup table.
     */
    constructor() {
        /**
         * @type {Map<string, Array<object>>}
         * A map from a mnemonic to a list of its possible instruction definitions.
         */
        this.instructionMap = new Map();
        this.instructionSetAnalysis = this._buildInstructionSet();
    }

    /**
     * Returns analysis of the instruction set including duplicates and missing opcodes.
     * @returns {object} Object containing duplicateMnemonicOperands, duplicateOpcodes, and missingSingleBytes arrays
     */
    getInstructionSetAnalysis() {
        return this.instructionSetAnalysis;
    }

    /**
     * Assembles Z80 source code into machine code.
     *
     * @param {string} sourceCode The Z80 assembly source code.
     * @returns {{success: boolean, loadAddress?: number, instructionDetails?: object[], errors?: {line: number, message: string}[]}}
     *          An object indicating success or failure. On success, it includes the
     *          load address and instruction details. On failure, it includes an array of errors.
     */
    assemble(sourceCode) {
        this.sourceLines = sourceCode.split('\n');
        
        this.symbols = {}; // Single symbol table for labels and constants
        this.dbLengths = {}; // Dictionary mapping DB symbol names to their string lengths
        this.errors = [];
        this.hexLiterals = new Map();
        this.loadAddress = 0; // Default to address 0
        this.currentAddress = 0; // Default to address 0
        this.parsedLines = [];
        this.instructionDetails = []; // Track instruction details for each source line
        this.firstOrgFound = false; // Track if we've seen the first ORG directive

        // --- First Pass: Parse lines, define symbols, and calculate addresses ---
        this._performFirstPass();
        // A forward reference in a layout expression must not change from a
        // number to a symbol between passes, especially for allocation sizes.
        for (const [name, line] of this.hexLiterals) {
            if (Object.hasOwn(this.symbols, name)) {
                this.errors.push({
                    line,
                    address: this.instructionDetails[line - 1].startAddress,
                    message: `Define '${name}' before using it here, or prefix the hex literal with 0.`
                });
            }
        }

        // --- Second Pass: Generate machine code (only with a complete symbol table) ---
        if (this.errors.length === 0) {
            this._performSecondPass();
        }

        if (this.errors.length > 0) {
            return {
                success: false,
                errors: this.errors,
            };
        }

        return {
            success: true,
            loadAddress: this.loadAddress,
            instructionDetails: this.instructionDetails,
        };
    }

    /**
     * PASS 1:
     * - Parses each line into a structured format (Intermediate Representation).
     * - Populates the symbol table (labels and equates).
     * - Calculates the memory address for each line.
     * - Reports syntax errors and undefined equates.
     */
    _performFirstPass() {
        // Initialize instruction details array with all source lines
        this.instructionDetails = new Array(this.sourceLines.length);
        
        // First, populate instructionDetails with all source lines
        for (let i = 0; i < this.sourceLines.length; i++) {
            this.instructionDetails[i] = {
                startAddress: null, // Will be filled during processing
                sourceString: this.sourceLines[i],
                opcodes: [] // Will be filled in second pass
            };
        }
        
        for (let i = 0; i < this.sourceLines.length; i++) {
            const lineNum = i + 1;

            // Record the current address for this line (before processing)
            this.instructionDetails[i].startAddress = this.currentAddress;

            // Every error a line can raise (syntax, expression, unknown symbol) is thrown
            // by the code that detects it and reported here exactly once, against the line
            try {
                const stopAssembly = this._firstPassLine(this.sourceLines[i], i, lineNum);
                if (stopAssembly) return;
            } catch (e) {
                this._reportError(lineNum, e.message);
            }
        }
    }

    // Processes one line in pass 1. Returns true when the pass must stop: END, or an
    // error that leaves the symbol table unusable.
    _firstPassLine(line, lineIndex, lineNum) {
        const parsed = this._parseLine(line, lineNum);
        if (!parsed) return false; // Skip empty/comment lines

        const operandLimits = Z80Assembler.DIRECTIVE_OPERANDS[parsed.mnemonic?.toUpperCase()];
        if (operandLimits) {
            const [min, max] = operandLimits;
            if (parsed.operands.length < min || parsed.operands.length > max) {
                throw new Error(`Invalid operand count for ${parsed.mnemonic}`);
            }
        }

        // Process ORG directive first to set addresses before processing labels
        if (parsed.mnemonic && parsed.mnemonic.toUpperCase() === 'ORG') {
            const origin = this._evaluateExpression(parsed.operands[0], this.symbols, lineNum);
            this.currentAddress = Z80Assembler._requireRange(origin, 0, 65535, 'ORG address');
            // Only set load address on the first ORG directive
            if (!this.firstOrgFound) {
                this.loadAddress = this.currentAddress;
                this.firstOrgFound = true;
            }
            // Update the instruction details for this ORG line
            this.instructionDetails[lineIndex].startAddress = this.currentAddress;
        }

        this.parsedLines.push(parsed);

        // If the line has a label, record its current address (unless it's an EQU)
        if (parsed.label) {
            const mnemonic = parsed.mnemonic ? parsed.mnemonic.toUpperCase() : '';
            if (mnemonic !== 'EQU') {
                if (this.symbols.hasOwnProperty(parsed.label.toUpperCase())) {
                    this._reportError(lineNum, `Duplicate label definition: '${parsed.label}'`);
                    return true; // Stop processing on duplicate label error
                } else {
                    this.symbols[parsed.label.toUpperCase()] = this.currentAddress;
                }
            }
        }

        // Process directives or calculate instruction size
        if (parsed.mnemonic) {
            const mnemonic = parsed.mnemonic.toUpperCase();
            switch (mnemonic) {
                case 'ORG':
                    // Already processed above
                    break;
                case 'EQU':
                    if (!parsed.label) {
                        this._reportError(lineNum, `EQU directive requires a label.`);
                    } else if (this.symbols.hasOwnProperty(parsed.label.toUpperCase())) {
                        this._reportError(lineNum, `Duplicate symbol definition: '${parsed.label}'`);
                        return true; // Stop processing on duplicate symbol error
                    } else {
                        this.symbols[parsed.label.toUpperCase()] = this._evaluateExpression(parsed.operands[0], this.symbols, lineNum);
                    }
                    break;
                case 'DB':
                case 'DEFB':
                    // Store string length if this DB has a label and contains a string
                    if (parsed.label && parsed.operands.length === 1) {
                        const operand = parsed.operands[0];
                        if (this._isStringLiteral(operand)) {
                            this.dbLengths[parsed.label.toUpperCase()] = this._stringLiteralValue(operand).length;
                        }
                    }
                    this._advanceAddress(this._calculateDataSize(parsed));
                    break;
                case 'DEFW':
                case 'DEFS':
                    this._advanceAddress(this._calculateDataSize(parsed));
                    break;
                case 'END':
                    // Stop processing further lines
                    return true;
                default:
                    // It's an instruction, so find its definition and size.
                    // The match is kept on the parsed line so pass 2 does not search again.
                    const instruction = this._resolveInstruction(parsed, lineNum);
                    if (instruction) {
                        parsed.instruction = instruction;
                        this._advanceAddress(instruction.size);
                    }
                    break; // Error already reported by _resolveInstruction
            }
        }
        return false;
    }

    /**
     * PASS 2:
     * - Iterates over the parsed lines (IR).
     * - Generates the final machine code bytes using the completed symbol table.
     * - Reports errors related to undefined labels or out-of-range values.
     */
    _performSecondPass() {
        for (const parsed of this.parsedLines) {
            // A failed line emits no bytes, but its reserved space still counts.
            this.currentAddress = this.instructionDetails[parsed.lineNum - 1].startAddress;
            try {
                this._secondPassLine(parsed);
            } catch (e) {
                this._reportError(parsed.lineNum, e.message);
            }
        }
    }

    _secondPassLine(parsed) {
        const mnemonic = parsed.mnemonic ? parsed.mnemonic.toUpperCase() : '';

        // Skip directives that don't generate code
        if (!mnemonic || ['ORG', 'EQU', 'END'].includes(mnemonic)) {
            if (mnemonic === 'END' && parsed.operands.length === 1) {
                // Accept the optional END address used by existing sample sources.
                const address = this._evaluateExpression(parsed.operands[0], this.symbols, parsed.lineNum);
                Z80Assembler._requireRange(address, 0, 65535, 'END address');
            }
            return;
        }

        let bytes;
        switch (mnemonic) {
            case 'DB':
            case 'DEFB':
                bytes = this._generateDataBytes(parsed);
                break;
            case 'DEFW':
                bytes = this._generateDataWords(parsed);
                break;
            case 'DEFS': {
                const size = this._evaluateExpression(parsed.operands[0], this.symbols, parsed.lineNum);
                const fill = parsed.operands.length > 1
                    ? this._evaluateExpression(parsed.operands[1], this.symbols, parsed.lineNum)
                    : 0;
                Z80Assembler._requireRange(fill, -128, 255, 'DEFS fill byte');
                bytes = Array(size).fill(fill & 0xFF);
                break;
            }
            default:
                // Pass 2 only runs when pass 1 resolved every instruction line
                bytes = this._generateInstructionBytes(parsed.instruction, parsed);
                break;
        }

        // Store the opcodes in the instruction details for this source line
        this.instructionDetails[parsed.lineNum - 1].opcodes = bytes;
    }


    /**
     * Parses a single line of assembly source code into its constituent parts.
     * @param {string} line - The raw line of code.
     * @param {number} lineNum - The line number, for error reporting.
     * @returns {object|null} A parsed line object or null for empty lines.
     */
    _parseLine(line, lineNum) {
        // Use the ExpressionParser for proper lexical analysis
        const parser = new ExpressionParser(line, this.symbols, lineNum, this);
        return parser.parseLine();
    }

    /**
     * Finds the matching instruction definition for a parsed line.
     * @param {object} parsedLine - The output from _parseLine.
     * @param {number} lineNum - The current line number.
     * @returns {object|null} The matched instruction definition or null.
     */
    _resolveInstruction(parsedLine, lineNum) {
        const { mnemonic, operands } = parsedLine;
        const candidates = this.instructionMap.get(mnemonic.toUpperCase());

        if (!candidates) {
            this._reportError(lineNum, `Unknown mnemonic '${mnemonic}'`);
            return null;
        }

        const upperOperands = operands.map(operand => operand.toUpperCase());

        // Candidates are pre-sorted during _buildInstructionSet (specific patterns before generic)
        for (const inst of candidates) {
            if (inst.operands.length !== operands.length) continue;

            const patternMatch = inst.operands.every((pattern, i) => {
                const operand = upperOperands[i];
                switch (pattern) {
                    case Z80Assembler.OPERAND.IMM8:
                    case Z80Assembler.OPERAND.IMM16:
                    case Z80Assembler.OPERAND.RELATIVE:
                        // These patterns match immediate values (not memory references)
                        return this._isImmediateValue(operand);
                    case Z80Assembler.OPERAND.MEM16:
                    case Z80Assembler.OPERAND.MEM8:
                        // These patterns match memory references: (expression)
                        return this._isMemoryReference(operand);
                    default:
                        // Exact match for registers or conditions (e.g., 'A', 'BC', 'NZ')
                        return pattern === operand;
                }
            });

            if (patternMatch) {
                return inst;
            }
        }

        this._reportError(lineNum, `Invalid operand combination for '${mnemonic}': ${operands.join(', ')}`);
        return null;
    }
    
    /**
     * Generates machine code for a given instruction and its operands.
     * @param {object} instruction - The matched instruction definition.
     * @param {object} parsedLine - The parsed line object with actual operands.
     * @returns {number[]} An array of bytes for the instruction.
     */
    _generateInstructionBytes(instruction, parsedLine) {
        const bytes = [...instruction.opcodes];
        const symbols = this.symbols;

        instruction.operands.forEach((pattern, i) => {
            const operandStr = parsedLine.operands[i];

            switch (pattern) {
                case Z80Assembler.OPERAND.IMM8: {
                    const value = this._evaluateExpression(operandStr, symbols, parsedLine.lineNum);
                    Z80Assembler._requireRange(value, -128, 255, '8-bit immediate value');
                    bytes.push(value & 0xFF);
                    break;
                }
                case Z80Assembler.OPERAND.IMM16: {
                    const value = this._evaluateExpression(operandStr, symbols, parsedLine.lineNum);
                    Z80Assembler._requireRange(value, -32768, 65535, '16-bit immediate value');
                    bytes.push(...this._wordToLittleEndianBytes(value));
                    break;
                }
                case Z80Assembler.OPERAND.MEM8: {
                    // Extract value from inside parentheses, e.g., "(255)" for I/O port
                    const portStr = operandStr.slice(1, -1);
                    const value = this._evaluateExpression(portStr, symbols, parsedLine.lineNum);
                    Z80Assembler._requireRange(value, 0, 255, '8-bit port address');
                    bytes.push(value & 0xFF);
                    break;
                }
                case Z80Assembler.OPERAND.MEM16: {
                    // Extract value from inside parentheses, e.g., "(1234)"
                    const addrStr = operandStr.slice(1, -1);
                    const value = this._evaluateExpression(addrStr, symbols, parsedLine.lineNum);
                    Z80Assembler._requireRange(value, 0, 65535, '16-bit memory address');
                    bytes.push(...this._wordToLittleEndianBytes(value));
                    break;
                }
                case Z80Assembler.OPERAND.RELATIVE: {
                    const targetAddr = this._evaluateExpression(operandStr, symbols, parsedLine.lineNum);
                    Z80Assembler._requireRange(targetAddr, 0, 65535, 'Relative jump address');
                    // Relative offset is from the address *after* the instruction
                    const distance = targetAddr - (this.currentAddress + instruction.size);
                    const halfMemory = Z80Assembler.MEMORY_SIZE / 2;
                    const offset = distance < -halfMemory ? distance + Z80Assembler.MEMORY_SIZE
                        : distance >= halfMemory ? distance - Z80Assembler.MEMORY_SIZE : distance;
                    if (offset < Z80Assembler.RELATIVE_MIN || offset > Z80Assembler.RELATIVE_MAX) {
                        throw new Error(`Relative jump target out of range. Offset is ${offset}.`);
                    }
                    bytes.push(offset & 0xFF); // Two's complement representation
                    break;
                }
                default:
                    // Literal pattern (like 'A', '(HL)', 'BC') - no bytes needed
                    break;
            }
        });

        return bytes;
    }


    /**
     * Evaluates basic arithmetic expressions with parentheses, +, -, *, /.
     * Throws an Error describing the problem when the expression cannot be evaluated.
     * @param {string} expr - The expression to evaluate.
     * @param {object} symbols - Symbol table for label/equate lookup.
     * @returns {number} The evaluated result.
     */
    _evaluateExpression(expr, symbols, lineNum) {
        const parser = new ExpressionParser(expr.trim(), symbols, lineNum, this);
        return parser.parseExpression();
    }

    // --- Helper methods for data directives (DB, DW, DS) ---

    _isStringLiteral(operand) {
        return operand.startsWith('"') && operand.endsWith('"');
    }

    // The string's characters with quotes removed and escape sequences applied
    _stringLiteralValue(operand) {
        return this._processEscapeSequences(operand.slice(1, -1));
    }

    _wordToLittleEndianBytes(value) {
        return [value & 0xFF, (value >> 8) & 0xFF];
    }

    _calculateDataSize(parsed) {
        const { mnemonic, operands } = parsed;
        if (mnemonic.toUpperCase() === 'DEFS') {
            return this._evaluateExpression(operands[0], this.symbols, parsed.lineNum);
        }

        let size = 0;
        for (const op of operands) {
            if (this._isStringLiteral(op)) {
                size += this._stringLiteralValue(op).length;
            } else {
                size += (mnemonic.toUpperCase() === 'DEFW' ? 2 : 1);
            }
        }
        return size;
    }

    _generateDataBytes(parsed) {
        const bytes = [];
        for (const op of parsed.operands) {
            if (this._isStringLiteral(op)) {
                const processedStr = this._stringLiteralValue(op);
                for (let i = 0; i < processedStr.length; i++) {
                    bytes.push(assemblerCharset.encodeCharacter(processedStr[i]));
                }
            } else {
                const value = this._evaluateExpression(op, this.symbols, parsed.lineNum);
                bytes.push(Z80Assembler._requireRange(value, -128, 255, 'DB byte') & 0xFF);
            }
        }
        return bytes;
    }

    _generateDataWords(parsed) {
        const bytes = [];
        for (const op of parsed.operands) {
            const value = this._evaluateExpression(op, this.symbols, parsed.lineNum);
            Z80Assembler._requireRange(value, -32768, 65535, 'DEFW word');
            bytes.push(...this._wordToLittleEndianBytes(value));
        }
        return bytes;
    }

    /**
     * Populates the instruction map with Z80 instruction definitions.
     */
    _buildInstructionSet() {
        const { IMM8, IMM16, MEM8, MEM16, RELATIVE } = Z80Assembler.OPERAND;
        const definitions = [
            
            { m: 'NOP', ops: [], opc: [0x00] },
            
            // LD instructions - sorted by opcode
            { m: 'LD', ops: ['BC', IMM16], opc: [0x01] },
            { m: 'LD', ops: ['(BC)', 'A'], opc: [0x02] },
            { m: 'LD', ops: ['B', IMM8], opc: [0x06] },
            { m: 'LD', ops: ['A', '(BC)'], opc: [0x0A] },
            { m: 'LD', ops: ['C', IMM8], opc: [0x0E] },
            { m: 'LD', ops: ['DE', IMM16], opc: [0x11] },
            { m: 'LD', ops: ['(DE)', 'A'], opc: [0x12] },
            { m: 'LD', ops: ['D', IMM8], opc: [0x16] },
            { m: 'LD', ops: ['A', '(DE)'], opc: [0x1A] },
            { m: 'LD', ops: ['E', IMM8], opc: [0x1E] },
            { m: 'LD', ops: ['HL', IMM16], opc: [0x21] },
            { m: 'LD', ops: [MEM16, 'HL'], opc: [0x22] },
            { m: 'LD', ops: ['H', IMM8], opc: [0x26] },
            { m: 'LD', ops: ['HL', MEM16], opc: [0x2A] },
            { m: 'LD', ops: ['L', IMM8], opc: [0x2E] },
            { m: 'LD', ops: ['SP', IMM16], opc: [0x31] },
            { m: 'LD', ops: [MEM16, 'A'], opc: [0x32] },
            { m: 'LD', ops: ['(HL)', IMM8], opc: [0x36] },
            { m: 'LD', ops: ['A', MEM16], opc: [0x3A] },
            { m: 'LD', ops: ['A', IMM8], opc: [0x3E] },
            { m: 'LD', ops: ['B', 'B'], opc: [0x40] },
            { m: 'LD', ops: ['B', 'C'], opc: [0x41] },
            { m: 'LD', ops: ['B', 'D'], opc: [0x42] },
            { m: 'LD', ops: ['B', 'E'], opc: [0x43] },
            { m: 'LD', ops: ['B', 'H'], opc: [0x44] },
            { m: 'LD', ops: ['B', 'L'], opc: [0x45] },
            { m: 'LD', ops: ['B', '(HL)'], opc: [0x46] },
            { m: 'LD', ops: ['B', 'A'], opc: [0x47] },
            { m: 'LD', ops: ['C', 'B'], opc: [0x48] },
            { m: 'LD', ops: ['C', 'C'], opc: [0x49] },
            { m: 'LD', ops: ['C', 'D'], opc: [0x4A] },
            { m: 'LD', ops: ['C', 'E'], opc: [0x4B] },
            { m: 'LD', ops: ['C', 'H'], opc: [0x4C] },
            { m: 'LD', ops: ['C', 'L'], opc: [0x4D] },
            { m: 'LD', ops: ['C', '(HL)'], opc: [0x4E] },
            { m: 'LD', ops: ['C', 'A'], opc: [0x4F] },
            { m: 'LD', ops: ['D', 'B'], opc: [0x50] },
            { m: 'LD', ops: ['D', 'C'], opc: [0x51] },
            { m: 'LD', ops: ['D', 'D'], opc: [0x52] },
            { m: 'LD', ops: ['D', 'E'], opc: [0x53] },
            { m: 'LD', ops: ['D', 'H'], opc: [0x54] },
            { m: 'LD', ops: ['D', 'L'], opc: [0x55] },
            { m: 'LD', ops: ['D', '(HL)'], opc: [0x56] },
            { m: 'LD', ops: ['D', 'A'], opc: [0x57] },
            { m: 'LD', ops: ['E', 'B'], opc: [0x58] },
            { m: 'LD', ops: ['E', 'C'], opc: [0x59] },
            { m: 'LD', ops: ['E', 'D'], opc: [0x5A] },
            { m: 'LD', ops: ['E', 'E'], opc: [0x5B] },
            { m: 'LD', ops: ['E', 'H'], opc: [0x5C] },
            { m: 'LD', ops: ['E', 'L'], opc: [0x5D] },
            { m: 'LD', ops: ['E', '(HL)'], opc: [0x5E] },
            { m: 'LD', ops: ['E', 'A'], opc: [0x5F] },
            { m: 'LD', ops: ['H', 'B'], opc: [0x60] },
            { m: 'LD', ops: ['H', 'C'], opc: [0x61] },
            { m: 'LD', ops: ['H', 'D'], opc: [0x62] },
            { m: 'LD', ops: ['H', 'E'], opc: [0x63] },
            { m: 'LD', ops: ['H', 'H'], opc: [0x64] },
            { m: 'LD', ops: ['H', 'L'], opc: [0x65] },
            { m: 'LD', ops: ['H', '(HL)'], opc: [0x66] },
            { m: 'LD', ops: ['H', 'A'], opc: [0x67] },
            { m: 'LD', ops: ['L', 'B'], opc: [0x68] },
            { m: 'LD', ops: ['L', 'C'], opc: [0x69] },
            { m: 'LD', ops: ['L', 'D'], opc: [0x6A] },
            { m: 'LD', ops: ['L', 'E'], opc: [0x6B] },
            { m: 'LD', ops: ['L', 'H'], opc: [0x6C] },
            { m: 'LD', ops: ['L', 'L'], opc: [0x6D] },
            { m: 'LD', ops: ['L', '(HL)'], opc: [0x6E] },
            { m: 'LD', ops: ['L', 'A'], opc: [0x6F] },
            { m: 'LD', ops: ['(HL)', 'B'], opc: [0x70] },
            { m: 'LD', ops: ['(HL)', 'C'], opc: [0x71] },
            { m: 'LD', ops: ['(HL)', 'D'], opc: [0x72] },
            { m: 'LD', ops: ['(HL)', 'E'], opc: [0x73] },
            { m: 'LD', ops: ['(HL)', 'H'], opc: [0x74] },
            { m: 'LD', ops: ['(HL)', 'L'], opc: [0x75] },
            { m: 'LD', ops: ['(HL)', 'A'], opc: [0x77] },
            { m: 'LD', ops: ['A', 'B'], opc: [0x78] },
            { m: 'LD', ops: ['A', 'C'], opc: [0x79] },
            { m: 'LD', ops: ['A', 'D'], opc: [0x7A] },
            { m: 'LD', ops: ['A', 'E'], opc: [0x7B] },
            { m: 'LD', ops: ['A', 'H'], opc: [0x7C] },
            { m: 'LD', ops: ['A', 'L'], opc: [0x7D] },
            { m: 'LD', ops: ['A', '(HL)'], opc: [0x7E] },

            // Control flow
            { m: 'CALL', ops: [IMM16], opc: [0xCD] },
            { m: 'CALL', ops: ['Z', IMM16], opc: [0xCC] },
            { m: 'CALL', ops: ['NZ', IMM16], opc: [0xC4] },
            { m: 'CALL', ops: ['C', IMM16], opc: [0xDC] },
            { m: 'CALL', ops: ['NC', IMM16], opc: [0xD4] },
            { m: 'RET', ops: [], opc: [0xC9] },
            { m: 'RET', ops: ['NZ'], opc: [0xC0] },
            { m: 'RET', ops: ['Z'], opc: [0xC8] },
            { m: 'RET', ops: ['NC'], opc: [0xD0] },
            { m: 'RET', ops: ['C'], opc: [0xD8] },

            { m: 'DJNZ', ops: [RELATIVE], opc: [0x10] },
            { m: 'JR', ops: [RELATIVE], opc: [0x18] },
            { m: 'JR', ops: ['NZ', RELATIVE], opc: [0x20] },
            { m: 'JR', ops: ['Z', RELATIVE], opc: [0x28] },
            { m: 'JR', ops: ['NC', RELATIVE], opc: [0x30] },
            { m: 'JR', ops: ['C', RELATIVE], opc: [0x38] },

            // Exchange instructions
            { m: 'EX', ops: ['AF', "AF'"], opc: [0x08] },
            { m: 'EX', ops: ['DE', 'HL'], opc: [0xEB] },
            { m: 'EX', ops: ['(SP)', 'HL'], opc: [0xE3] },
            
            // Jumps
            { m: 'JP', ops: [IMM16], opc: [0xC3] },
            { m: 'JP', ops: ['Z', IMM16], opc: [0xCA] },
            { m: 'JP', ops: ['NZ', IMM16], opc: [0xC2] },
            { m: 'JP', ops: ['C', IMM16], opc: [0xDA] },
            { m: 'JP', ops: ['NC', IMM16], opc: [0xD2] },
            { m: 'JP', ops: ['(HL)'], opc: [0xE9] },

            // Arithmetic
            { m: 'INC', ops: ['A'], opc: [0x3C] },
            { m: 'INC', ops: ['B'], opc: [0x04] },
            { m: 'INC', ops: ['C'], opc: [0x0C] },
            { m: 'INC', ops: ['D'], opc: [0x14] },
            { m: 'INC', ops: ['E'], opc: [0x1C] },
            { m: 'INC', ops: ['H'], opc: [0x24] },
            { m: 'INC', ops: ['L'], opc: [0x2C] },
            { m: 'INC', ops: ['BC'], opc: [0x03] },
            { m: 'INC', ops: ['DE'], opc: [0x13] },
            { m: 'INC', ops: ['HL'], opc: [0x23] },
            { m: 'INC', ops: ['SP'], opc: [0x33] },
            { m: 'INC', ops: ['(HL)'], opc: [0x34] },
            { m: 'DEC', ops: ['A'], opc: [0x3D] },
            { m: 'DEC', ops: ['B'], opc: [0x05] },
            { m: 'DEC', ops: ['C'], opc: [0x0D] },
            { m: 'DEC', ops: ['D'], opc: [0x15] },
            { m: 'DEC', ops: ['E'], opc: [0x1D] },
            { m: 'DEC', ops: ['H'], opc: [0x25] },
            { m: 'DEC', ops: ['L'], opc: [0x2D] },
            { m: 'DEC', ops: ['(HL)'], opc: [0x35] },
            { m: 'DEC', ops: ['BC'], opc: [0x0B] },
            { m: 'DEC', ops: ['DE'], opc: [0x1B] },
            { m: 'DEC', ops: ['HL'], opc: [0x2B] },
            { m: 'DEC', ops: ['SP'], opc: [0x3B] },
            { m: 'ADD', ops: ['HL', 'BC'], opc: [0x09] },
            { m: 'ADD', ops: ['HL', 'DE'], opc: [0x19] },
            { m: 'ADD', ops: ['HL', 'HL'], opc: [0x29] },
            { m: 'ADD', ops: ['HL', 'SP'], opc: [0x39] },
            { m: 'ADD', ops: ['A', 'A'], opc: [0x87] },
            { m: 'ADD', ops: ['A', 'B'], opc: [0x80] },
            { m: 'ADD', ops: ['A', 'C'], opc: [0x81] },
            { m: 'ADD', ops: ['A', 'D'], opc: [0x82] },
            { m: 'ADD', ops: ['A', 'E'], opc: [0x83] },
            { m: 'ADD', ops: ['A', 'H'], opc: [0x84] },
            { m: 'ADD', ops: ['A', 'L'], opc: [0x85] },
            { m: 'ADD', ops: ['A', IMM8], opc: [0xC6] },
            { m: 'ADD', ops: ['A', '(HL)'], opc: [0x86] },
            { m: 'ADC', ops: ['A', 'H'], opc: [0x8C] },
            { m: 'ADC', ops: ['A', IMM8], opc: [0xCE] },
            { m: 'SUB', ops: ['A'], opc: [0x97] },
            { m: 'SUB', ops: [IMM8], opc: [0xD6] },
            { m: 'SUB', ops: ['B'], opc: [0x90] },
            { m: 'SUB', ops: ['C'], opc: [0x91] },
            { m: 'SUB', ops: ['D'], opc: [0x92] },
            { m: 'SUB', ops: ['E'], opc: [0x93] },
            { m: 'SUB', ops: ['H'], opc: [0x94] },
            { m: 'SUB', ops: ['L'], opc: [0x95] },
            { m: 'SUB', ops: ['(HL)'], opc: [0x96] },
            { m: 'SBC', ops: ['A', 'A'], opc: [0x9F] },
            { m: 'SBC', ops: ['A', 'B'], opc: [0x98] },
            { m: 'SBC', ops: ['A', 'C'], opc: [0x99] },
            { m: 'SBC', ops: ['A', 'D'], opc: [0x9A] },
            { m: 'SBC', ops: ['A', 'E'], opc: [0x9B] },
            { m: 'SBC', ops: ['A', 'H'], opc: [0x9C] },
            { m: 'SBC', ops: ['A', 'L'], opc: [0x9D] },
            { m: 'SBC', ops: ['A', '(HL)'], opc: [0x9E] },
            { m: 'SBC', ops: ['A', IMM8], opc: [0xDE] },
            
            // Logic and comparison
            { m: 'CP', ops: [IMM8], opc: [0xFE] },
            { m: 'CP', ops: ['B'], opc: [0xB8] },
            { m: 'CP', ops: ['C'], opc: [0xB9] },
            { m: 'CP', ops: ['D'], opc: [0xBA] },
            { m: 'CP', ops: ['E'], opc: [0xBB] },
            { m: 'CP', ops: ['H'], opc: [0xBC] },
            { m: 'CP', ops: ['L'], opc: [0xBD] },
            { m: 'CP', ops: ['(HL)'], opc: [0xBE] },
            { m: 'CP', ops: ['A'], opc: [0xBF] },
            { m: 'OR', ops: ['A'], opc: [0xB7] },
            { m: 'OR', ops: ['B'], opc: [0xB0] },
            { m: 'OR', ops: ['C'], opc: [0xB1] },
            { m: 'OR', ops: ['D'], opc: [0xB2] },
            { m: 'OR', ops: ['E'], opc: [0xB3] },
            { m: 'OR', ops: ['H'], opc: [0xB4] },
            { m: 'OR', ops: ['L'], opc: [0xB5] },
            { m: 'OR', ops: ['(HL)'], opc: [0xB6] },
            { m: 'OR', ops: [IMM8], opc: [0xF6] },
            { m: 'XOR', ops: ['A'], opc: [0xAF] },
            { m: 'XOR', ops: ['B'], opc: [0xA8] },
            { m: 'XOR', ops: ['C'], opc: [0xA9] },
            { m: 'XOR', ops: ['D'], opc: [0xAA] },
            { m: 'XOR', ops: ['E'], opc: [0xAB] },
            { m: 'XOR', ops: ['H'], opc: [0xAC] },
            { m: 'XOR', ops: ['L'], opc: [0xAD] },
            { m: 'XOR', ops: ['(HL)'], opc: [0xAE] },
            { m: 'XOR', ops: [IMM8], opc: [0xEE] },
            { m: 'AND', ops: ['A'], opc: [0xA7] },
            { m: 'AND', ops: ['B'], opc: [0xA0] },
            { m: 'AND', ops: ['C'], opc: [0xA1] },
            { m: 'AND', ops: ['D'], opc: [0xA2] },
            { m: 'AND', ops: ['E'], opc: [0xA3] },
            { m: 'AND', ops: ['H'], opc: [0xA4] },
            { m: 'AND', ops: ['L'], opc: [0xA5] },
            { m: 'AND', ops: ['(HL)'], opc: [0xA6] },
            { m: 'AND', ops: [IMM8], opc: [0xE6] },
            { m: 'NEG', ops: [], opc: [0xED, 0x44] },
            
            // Rotate and shift
            { m: 'RLCA', ops: [], opc: [0x07] },
            { m: 'RLA', ops: [], opc: [0x17] },
            { m: 'RRCA', ops: [], opc: [0x0F] },
            { m: 'RRA', ops: [], opc: [0x1F] },
            
            // Flag operations
            { m: 'SCF', ops: [], opc: [0x37] },
            { m: 'CCF', ops: [], opc: [0x3F] },
            { m: 'CPL', ops: [], opc: [0x2F] },

            // Block operations
            { m: 'LDIR', ops: [], opc: [0xED, 0xB0] },
            { m: 'CPIR', ops: [], opc: [0xED, 0xB1] },
            { m: 'EXX', ops: [], opc: [0xD9] },

            // Stack operations
            { m: 'PUSH', ops: ['BC'], opc: [0xC5] },
            { m: 'PUSH', ops: ['DE'], opc: [0xD5] },
            { m: 'PUSH', ops: ['HL'], opc: [0xE5] },
            { m: 'PUSH', ops: ['AF'], opc: [0xF5] },
            { m: 'POP', ops: ['BC'], opc: [0xC1] },
            { m: 'POP', ops: ['DE'], opc: [0xD1] },
            { m: 'POP', ops: ['HL'], opc: [0xE1] },
            { m: 'POP', ops: ['AF'], opc: [0xF1] },
            
            // I/O operations
            { m: 'IN', ops: ['A', MEM8], opc: [0xDB] },
            { m: 'OUT', ops: [MEM8, 'A'], opc: [0xD3] },
            
            // Shift and rotate instructions
            { m: 'SLA', ops: ['A'], opc: [0xCB, 0x27] },
            { m: 'SLA', ops: ['B'], opc: [0xCB, 0x20] },
            { m: 'SLA', ops: ['C'], opc: [0xCB, 0x21] },
            { m: 'SLA', ops: ['D'], opc: [0xCB, 0x22] },
            { m: 'SLA', ops: ['E'], opc: [0xCB, 0x23] },
            { m: 'SLA', ops: ['H'], opc: [0xCB, 0x24] },
            { m: 'SLA', ops: ['L'], opc: [0xCB, 0x25] },
            { m: 'SLA', ops: ['(HL)'], opc: [0xCB, 0x26] },
            
            { m: 'SRA', ops: ['A'], opc: [0xCB, 0x2F] },
            { m: 'SRA', ops: ['B'], opc: [0xCB, 0x28] },
            { m: 'SRA', ops: ['C'], opc: [0xCB, 0x29] },
            { m: 'SRA', ops: ['D'], opc: [0xCB, 0x2A] },
            { m: 'SRA', ops: ['E'], opc: [0xCB, 0x2B] },
            { m: 'SRA', ops: ['H'], opc: [0xCB, 0x2C] },
            { m: 'SRA', ops: ['L'], opc: [0xCB, 0x2D] },
            { m: 'SRA', ops: ['(HL)'], opc: [0xCB, 0x2E] },
            
            { m: 'SRL', ops: ['A'], opc: [0xCB, 0x3F] },
            { m: 'SRL', ops: ['B'], opc: [0xCB, 0x38] },
            { m: 'SRL', ops: ['C'], opc: [0xCB, 0x39] },
            { m: 'SRL', ops: ['D'], opc: [0xCB, 0x3A] },
            { m: 'SRL', ops: ['E'], opc: [0xCB, 0x3B] },
            { m: 'SRL', ops: ['H'], opc: [0xCB, 0x3C] },
            { m: 'SRL', ops: ['L'], opc: [0xCB, 0x3D] },
            { m: 'SRL', ops: ['(HL)'], opc: [0xCB, 0x3E] },
            
            // Rotate instructions (CB prefix)
            { m: 'RLC', ops: ['A'], opc: [0xCB, 0x07] },
            { m: 'RLC', ops: ['B'], opc: [0xCB, 0x00] },
            { m: 'RLC', ops: ['C'], opc: [0xCB, 0x01] },
            { m: 'RLC', ops: ['D'], opc: [0xCB, 0x02] },
            { m: 'RLC', ops: ['E'], opc: [0xCB, 0x03] },
            { m: 'RLC', ops: ['H'], opc: [0xCB, 0x04] },
            { m: 'RLC', ops: ['L'], opc: [0xCB, 0x05] },
            { m: 'RLC', ops: ['(HL)'], opc: [0xCB, 0x06] },
            
            { m: 'RRC', ops: ['A'], opc: [0xCB, 0x0F] },
            { m: 'RRC', ops: ['B'], opc: [0xCB, 0x08] },
            { m: 'RRC', ops: ['C'], opc: [0xCB, 0x09] },
            { m: 'RRC', ops: ['D'], opc: [0xCB, 0x0A] },
            { m: 'RRC', ops: ['E'], opc: [0xCB, 0x0B] },
            { m: 'RRC', ops: ['H'], opc: [0xCB, 0x0C] },
            { m: 'RRC', ops: ['L'], opc: [0xCB, 0x0D] },
            { m: 'RRC', ops: ['(HL)'], opc: [0xCB, 0x0E] },
            
            { m: 'RL', ops: ['A'], opc: [0xCB, 0x17] },
            { m: 'RL', ops: ['B'], opc: [0xCB, 0x10] },
            { m: 'RL', ops: ['C'], opc: [0xCB, 0x11] },
            { m: 'RL', ops: ['D'], opc: [0xCB, 0x12] },
            { m: 'RL', ops: ['E'], opc: [0xCB, 0x13] },
            { m: 'RL', ops: ['H'], opc: [0xCB, 0x14] },
            { m: 'RL', ops: ['L'], opc: [0xCB, 0x15] },
            { m: 'RL', ops: ['(HL)'], opc: [0xCB, 0x16] },
            
            { m: 'RR', ops: ['A'], opc: [0xCB, 0x1F] },
            { m: 'RR', ops: ['B'], opc: [0xCB, 0x18] },
            { m: 'RR', ops: ['C'], opc: [0xCB, 0x19] },
            { m: 'RR', ops: ['D'], opc: [0xCB, 0x1A] },
            { m: 'RR', ops: ['E'], opc: [0xCB, 0x1B] },
            { m: 'RR', ops: ['H'], opc: [0xCB, 0x1C] },
            { m: 'RR', ops: ['L'], opc: [0xCB, 0x1D] },
            { m: 'RR', ops: ['(HL)'], opc: [0xCB, 0x1E] },
            
            // Bit test instructions  
            { m: 'BIT', ops: ['0', 'A'], opc: [0xCB, 0x47] },
            { m: 'BIT', ops: ['1', 'A'], opc: [0xCB, 0x4F] },
            { m: 'BIT', ops: ['2', 'A'], opc: [0xCB, 0x57] },
            { m: 'BIT', ops: ['3', 'A'], opc: [0xCB, 0x5F] },
            { m: 'BIT', ops: ['4', 'A'], opc: [0xCB, 0x67] },
            { m: 'BIT', ops: ['5', 'A'], opc: [0xCB, 0x6F] },
            { m: 'BIT', ops: ['6', 'A'], opc: [0xCB, 0x77] },
            { m: 'BIT', ops: ['7', 'A'], opc: [0xCB, 0x7F] },
            { m: 'BIT', ops: ['7', 'B'], opc: [0xCB, 0x78] },
            { m: 'BIT', ops: ['7', '(HL)'], opc: [0xCB, 0x7E] },
            { m: 'BIT', ops: ['7', 'E'], opc: [0xCB, 0x7B] },
            { m: 'BIT', ops: ['7', 'D'], opc: [0xCB, 0x7A] },
            
            // SET bit instructions
            { m: 'SET', ops: ['0', 'A'], opc: [0xCB, 0xC7] },
            { m: 'SET', ops: ['0', 'B'], opc: [0xCB, 0xC0] },
            { m: 'SET', ops: ['0', 'C'], opc: [0xCB, 0xC1] },
            { m: 'SET', ops: ['0', 'D'], opc: [0xCB, 0xC2] },
            { m: 'SET', ops: ['0', 'E'], opc: [0xCB, 0xC3] },
            { m: 'SET', ops: ['0', 'H'], opc: [0xCB, 0xC4] },
            { m: 'SET', ops: ['0', 'L'], opc: [0xCB, 0xC5] },
            { m: 'SET', ops: ['0', '(HL)'], opc: [0xCB, 0xC6] },
            { m: 'SET', ops: ['1', 'A'], opc: [0xCB, 0xCF] },
            { m: 'SET', ops: ['1', 'B'], opc: [0xCB, 0xC8] },
            { m: 'SET', ops: ['1', 'C'], opc: [0xCB, 0xC9] },
            { m: 'SET', ops: ['1', 'D'], opc: [0xCB, 0xCA] },
            { m: 'SET', ops: ['1', 'E'], opc: [0xCB, 0xCB] },
            { m: 'SET', ops: ['1', 'H'], opc: [0xCB, 0xCC] },
            { m: 'SET', ops: ['1', 'L'], opc: [0xCB, 0xCD] },
            { m: 'SET', ops: ['1', '(HL)'], opc: [0xCB, 0xCE] },
            { m: 'SET', ops: ['7', 'A'], opc: [0xCB, 0xFF] },
            { m: 'SET', ops: ['7', 'B'], opc: [0xCB, 0xF8] },
            { m: 'SET', ops: ['7', 'C'], opc: [0xCB, 0xF9] },
            { m: 'SET', ops: ['7', 'D'], opc: [0xCB, 0xFA] },
            { m: 'SET', ops: ['7', 'E'], opc: [0xCB, 0xFB] },
            { m: 'SET', ops: ['7', 'H'], opc: [0xCB, 0xFC] },
            { m: 'SET', ops: ['7', 'L'], opc: [0xCB, 0xFD] },
            { m: 'SET', ops: ['7', '(HL)'], opc: [0xCB, 0xFE] },
            
            // RES bit instructions
            { m: 'RES', ops: ['0', 'A'], opc: [0xCB, 0x87] },
            { m: 'RES', ops: ['0', 'B'], opc: [0xCB, 0x80] },
            { m: 'RES', ops: ['0', 'C'], opc: [0xCB, 0x81] },
            { m: 'RES', ops: ['0', 'D'], opc: [0xCB, 0x82] },
            { m: 'RES', ops: ['0', 'E'], opc: [0xCB, 0x83] },
            { m: 'RES', ops: ['0', 'H'], opc: [0xCB, 0x84] },
            { m: 'RES', ops: ['0', 'L'], opc: [0xCB, 0x85] },
            { m: 'RES', ops: ['0', '(HL)'], opc: [0xCB, 0x86] },
            { m: 'RES', ops: ['1', 'A'], opc: [0xCB, 0x8F] },
            { m: 'RES', ops: ['1', 'B'], opc: [0xCB, 0x88] },
            { m: 'RES', ops: ['1', 'C'], opc: [0xCB, 0x89] },
            { m: 'RES', ops: ['1', 'D'], opc: [0xCB, 0x8A] },
            { m: 'RES', ops: ['1', 'E'], opc: [0xCB, 0x8B] },
            { m: 'RES', ops: ['1', 'H'], opc: [0xCB, 0x8C] },
            { m: 'RES', ops: ['1', 'L'], opc: [0xCB, 0x8D] },
            { m: 'RES', ops: ['1', '(HL)'], opc: [0xCB, 0x8E] },
            { m: 'RES', ops: ['7', 'A'], opc: [0xCB, 0xBF] },
            { m: 'RES', ops: ['7', 'B'], opc: [0xCB, 0xB8] },
            { m: 'RES', ops: ['7', 'C'], opc: [0xCB, 0xB9] },
            { m: 'RES', ops: ['7', 'D'], opc: [0xCB, 0xBA] },
            { m: 'RES', ops: ['7', 'E'], opc: [0xCB, 0xBB] },
            { m: 'RES', ops: ['7', 'H'], opc: [0xCB, 0xBC] },
            { m: 'RES', ops: ['7', 'L'], opc: [0xCB, 0xBD] },
            { m: 'RES', ops: ['7', '(HL)'], opc: [0xCB, 0xBE] },

            { m: 'HALT', ops: [], opc: [0x76] },

        ];

        const opcodes = new Set();
        const mnemonicOperands = new Set();
        const duplicateMnemonicOperands = [];
        const duplicateOpcodes = [];
        
        definitions.forEach(def => {
            const mnemonic = def.m.toUpperCase();
            const mnemonicOperand = mnemonic + '|' + def.ops.join(',');
            
            if (mnemonicOperands.has(mnemonicOperand)) {
                duplicateMnemonicOperands.push(mnemonicOperand);
            } else {
                mnemonicOperands.add(mnemonicOperand);
            }
            
            const opcodeSeq = def.opc.join(','); // Complete opcode sequence
            if (opcodes.has(opcodeSeq)) {
                duplicateOpcodes.push(def.opc.map(x => '0x' + formatHex2(x)).join(','));
            } else {
                opcodes.add(opcodeSeq);
            }
            
            if (!this.instructionMap.has(mnemonic)) {
                this.instructionMap.set(mnemonic, []);
            }
            // Size is fixed per definition: opcode bytes plus the operand value bytes
            const operandBytes = def.ops.reduce(
                (total, pattern) => total + (Z80Assembler._isGenericOperand(pattern) ? Z80Assembler.OPERAND_SIZE[pattern] : 0),
                0
            );
            this.instructionMap.get(mnemonic).push({
                operands: def.ops,
                opcodes: def.opc,
                size: def.opc.length + operandBytes
            });
        });

        // Pre-sort candidates for each mnemonic (specific patterns before generic ones)
        const hasGenericOperand = (inst) => inst.operands.some(Z80Assembler._isGenericOperand);
        for (const [, candidates] of this.instructionMap) {
            candidates.sort((a, b) => {
                const aHasGeneric = hasGenericOperand(a);
                const bHasGeneric = hasGenericOperand(b);
                if (aHasGeneric && !bHasGeneric) return 1;
                if (!aHasGeneric && bHasGeneric) return -1;
                return 0;
            });
        }

        const missingSingleBytes = [];
        for (let i = 0; i < 256; i++) {
            const hex2 = formatHex2(i);
            if (!opcodes.has(hex2)) missingSingleBytes.push('0x' + hex2);
        }

        return {duplicateMnemonicOperands, duplicateOpcodes, missingSingleBytes };
    }

    /**
     * Processes source escapes before ZX81 character encoding.
     * @param {string} str - The string containing potential escape sequences.
     * @returns {string} The string with escape sequences converted to actual characters.
     */
    _processEscapeSequences(str) {
        let result = '';
        let i = 0;
        while (i < str.length) {
            if (str[i] === '\\' && i + 1 < str.length) {
                const escapeChar = str[i + 1];
                switch (escapeChar) {
                    case 'n': result += '\n'; break;      // newline (10)
                    case 't': result += '\t'; break;      // tab (9)
                    case 'r': result += '\r'; break;      // carriage return (13)
                    case '0': result += '\0'; break;      // null (0)
                    case '\\': result += '\\'; break;     // backslash (92)
                    case "'": result += "'"; break;       // single quote (39)
                    case '"': result += '"'; break;       // double quote (34)
                    default:
                        // Unknown escape sequence, keep the backslash and character
                        result += '\\' + escapeChar;
                        break;
                }
                i += 2; // Skip both the backslash and the escape character
            } else {
                result += str[i];
                i++;
            }
        }
        return result;
    }

    /**
     * Determines if an operand is an immediate value based on the grammar.
     * immediate = arithmetic_expression
     * This means anything that's not a memory reference or register.
     */
    _isImmediateValue(operand) {
        return !this._isMemoryReference(operand);
    }

    /**
     * Determines if an operand represents a memory reference vs immediate value with parentheses.
     * Memory reference: (expression) - entire operand wrapped in balanced parentheses
     * Immediate: expressions that may contain parentheses for mathematical grouping
     * Examples:
     *   (1+2)     -> memory reference (load from address 3)
     *   (1)+(2)   -> immediate value (arithmetic: 1+2=3)
     *   5+(3*2)   -> immediate value (arithmetic: 5+6=11)
     *   ($8000)   -> memory reference (load from address $8000)
     * @param {string} operand - The operand to analyze
     * @returns {boolean} True if operand is a memory reference, false if immediate
     */
    _isMemoryReference(operand) {
        if (!operand.startsWith('(') || !operand.endsWith(')')) {
            return false;
        }

        // Check if the entire operand is wrapped in balanced parentheses.
        // The first '(' must only be closed by the last ')'.
        let depth = 0;
        // A character literal can contain a parenthesis without grouping anything.
        const grouping = operand.replace(/'(?:\\.|[^'\\])'/g, '0');

        for (let index = 0; index < grouping.length; index++) {
            if (grouping[index] === '(') {
                depth++;
            } else if (grouping[index] === ')') {
                depth--;
                // If the first opening paren closes before the end, it's not a pure memory ref
                if (depth === 0 && index < grouping.length - 1) {
                    return false;
                }
            }
        }

        return depth === 0;
    }

    /**
     * Records an error with its line number and current address when known.
     * @param {number} lineNum - The line number where the error occurred.
     * @param {string} message - The error description.
     */
    _reportError(lineNum, message) {
        this.errors.push({
            line: lineNum,
            address: this.currentAddress,
            message
        });
    }


    /**
     * Calculates CRC-16-CCITT for a byte array.
     * @param {number[]} bytes - The array of bytes to calculate CRC for.
     * @returns {number} The 16-bit CRC value.
     */
    _calculateCRC16(bytes) {
        let crc16 = 0xFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc16 ^= (bytes[i] << 8);
            for (let j = 0; j < 8; j++) {
                if (crc16 & 0x8000) {
                    crc16 = (crc16 << 1) ^ 0x1021;
                } else {
                    crc16 = crc16 << 1;
                }
                crc16 &= 0xFFFF; // Keep it 16-bit
            }
        }
        return crc16;
    }

    /**
     * Formats the machine code into a human-readable hex dump.
     * @param {object[]} instructionDetails - The array of instruction details.
     * @param {number} loadAddress - The starting address for the display.
     * @returns {string} A formatted string representation of the machine code.
     */
    generateMachineCodeListing(instructionDetails, loadAddress) {
        // Build sparse memory from instruction details with the same loader the simulator uses
        const memory = {};
        Z80Assembler.loadOpcodesIntoMemory(memory, instructionDetails);
        const addresses = Object.keys(memory).map(Number);

        if (addresses.length === 0) {
            return Z80Assembler.EMPTY_LISTING;
        }

        const minAddress = addresses.reduce((lowest, addr) => Math.min(lowest, addr));
        const maxAddress = addresses.reduce((highest, addr) => Math.max(highest, addr));

        let output = "";

        // Iterate through addresses, handling sparse memory with gaps between ORG segments
        let currentAddress = minAddress;
        
        while (currentAddress <= maxAddress) {
            // Find next group of consecutive bytes (up to 8)
            const rowBytes = [];
            const rowStartAddress = currentAddress;
            
            for (let i = 0; i < 8 && currentAddress <= maxAddress; i++) {
                if (memory.hasOwnProperty(currentAddress)) {
                    rowBytes.push(memory[currentAddress]);
                    currentAddress++;
                } else {
                    // Skip gap in memory (between ORG segments)
                    currentAddress++;
                    while (currentAddress <= maxAddress && !memory.hasOwnProperty(currentAddress)) {
                        currentAddress++;
                    }
                    break; // Start new row at next memory segment
                }
            }
            
            // Only output row if we found bytes
            if (rowBytes.length > 0) {
            
                // Calculate CRC16 for this line (address bytes + data bytes)
                const lineBytes = [...this._wordToLittleEndianBytes(rowStartAddress), ...rowBytes];
                const lineCRC16 = this._calculateCRC16(lineBytes);

                // Address part (decimal)
                output += `${rowStartAddress} `;

                // Data column - decimal values separated by commas, plus line CRC16
                const decimalData = rowBytes.map(b => b.toString()).join(',');
                output += `Data ${decimalData},${lineCRC16}\n`;
            }
        }

        return output;
    }
}

/**
 * Recursive descent parser for Z80 assembly expressions
 * Grammar:
 *   Expression := Term (('+'|'-') Term)*
 *   Term := Factor (('*'|'/') Factor)*
 *   Factor := Number | Symbol | '(' Expression ')' | '-' Factor | FunctionCall
 *   FunctionCall := Identifier '(' Expression ')'
 */
class ExpressionParser {
    constructor(expr, symbols, lineNum, assembler) {
        this.expr = expr;
        this.symbols = symbols;
        this.lineNum = lineNum;
        this.assembler = assembler;
        this.pos = 0;
    }

    // Get current character
    peek() {
        return this.pos < this.expr.length ? this.expr[this.pos] : '';
    }

    // Advance position and return current character
    next() {
        return this.pos < this.expr.length ? this.expr[this.pos++] : '';
    }

    // Skip whitespace
    skipWhitespace() {
        while (this.peek() === ' ' || this.peek() === '\t' || this.peek() === '\n' || this.peek() === '\r') {
            this.next();
        }
    }

    // Parse a complete expression; throws on any syntax or evaluation error
    parseExpression() {
        const result = this.parseAddSubtract();
        if (this.pos < this.expr.length) {
            throw new Error(`Unexpected character '${this.peek()}' at position ${this.pos}`);
        }
        if (!Number.isSafeInteger(result)) {
            throw new Error(`Expression must resolve to a safe integer: ${this.expr}`);
        }
        return result;
    }

    // Parse addition and subtraction (lowest precedence)
    parseAddSubtract() {
        this.skipWhitespace();
        let left = this.parseMultiplyDivide();
        
        this.skipWhitespace();
        while (this.peek() === '+' || this.peek() === '-') {
            const op = this.next();
            this.skipWhitespace();
            const right = this.parseMultiplyDivide();

            if (op === '+') {
                left = left + right;
            } else {
                left = left - right;
            }
            this.skipWhitespace();
        }
        
        return left;
    }

    // Parse multiplication and division (higher precedence)
    parseMultiplyDivide() {
        let left = this.parseFactor();
        
        this.skipWhitespace();
        while (this.peek() === '*' || this.peek() === '/') {
            const op = this.next();
            this.skipWhitespace();
            const right = this.parseFactor();

            if (op === '*') {
                left = left * right;
            } else {
                if (right === 0) {
                    throw new Error('Division by zero');
                }
                left = Math.floor(left / right);
            }
            this.skipWhitespace();
        }
        
        return left;
    }

    // Parse factors (highest precedence)
    parseFactor() {
        this.skipWhitespace();
        
        // Handle unary minus
        if (this.peek() === '-') {
            this.next();
            return -this.parseFactor();
        }
        
        // Handle parentheses
        if (this.peek() === '(') {
            this.next(); // consume '('
            this.skipWhitespace();
            const result = this.parseAddSubtract();
            this.skipWhitespace();
            if (this.peek() !== ')') {
                throw new Error(`Missing closing parenthesis, found '${this.peek()}' at position ${this.pos}`);
            }
            this.next(); // consume ')'
            return result;
        }
        
        // Handle function calls and identifiers
        if (this.isIdentifierStart(this.peek())) {
            return this.parseIdentifierOrFunction();
        }
        
        // Handle numbers
        if (this.isDigit(this.peek()) || this.peek() === '$' || this.peek() === '%') {
            return this.parseNumber();
        }
        
        // Handle character literals
        if (this.peek() === "'") {
            this.next(); // consume opening '
            if (this.peek() === "'") {
                throw new Error('Empty character literal');
            }
            
            let charContent = '';
            
            // Handle escape sequence
            if (this.peek() === '\\') {
                this.next(); // consume backslash
                const escapeChar = this.next(); // get escape character
                if (escapeChar === '') {
                    throw new Error('Unterminated escape sequence in character literal');
                }
                charContent = '\\' + escapeChar;
            } else {
                charContent = this.next(); // get regular character
            }
            
            if (this.peek() !== "'") {
                throw new Error('Unterminated character literal');
            }
            this.next(); // consume closing '
            
            // Process escape sequences and get the resulting character
            const processedChar = this.assembler._processEscapeSequences(charContent);
            if (processedChar.length !== 1) {
                throw new Error('Character literals must resolve to exactly one character');
            }
            return assemblerCharset.encodeCharacter(processedChar);
        }
        
        // Handle string literals (not allowed in arithmetic expressions)
        if (this.peek() === '"') {
            throw new Error('String literals not allowed in arithmetic expressions');
        }
        
        throw new Error(`Unexpected character '${this.peek()}'`);
    }

    // Parse identifier or function call
    parseIdentifierOrFunction() {
        const identifier = this.parseIdentifier();

        // Check if it's a function call
        if (this.peek() === '(') {
            this.next(); // consume '('
            
            if (identifier.toLowerCase() === 'len') {
                // For len(), we need the symbol name, not its value
                const symbolName = this.parseSymbolName();
                if (this.peek() !== ')') {
                    throw new Error('Missing closing parenthesis in function call');
                }
                this.next(); // consume ')'
                
                // Handle len() function
                return this.handleLenFunction(symbolName);
            } else if (identifier.toLowerCase() === 'chr') {
                // For chr(), we need to evaluate the expression
                this.skipWhitespace();
                const charCode = this.parseAddSubtract();
                this.skipWhitespace();
                if (this.peek() !== ')') {
                    throw new Error('Missing closing parenthesis in chr() function call');
                }
                this.next(); // consume ')'
                
                // Handle chr() function
                return this.handleChrFunction(charCode);
            } else {
                throw new Error(`Unknown function: ${identifier}`);
            }
        }
        
        // Regular symbol lookup
        return this.lookupSymbol(identifier);
    }

    // Parse symbol name for function arguments (don't evaluate, just return name)
    parseSymbolName() {
        if (!this.isIdentifierStart(this.peek())) {
            throw new Error('Expected symbol name');
        }

        return this.parseIdentifier();
    }

    // Handle len() function
    handleLenFunction(symbolName) {
        const upperName = symbolName.toUpperCase();
        
        // Check if it's in the DB lengths dictionary
        if (upperName in this.assembler.dbLengths) {
            return this.assembler.dbLengths[upperName];
        }
        
        // Check if symbol exists at all
        const symbol = this.symbols[upperName];
        if (symbol === undefined) {
            throw new Error(`Symbol '${symbolName}' not found`);
        }
        
        throw new Error(`Symbol '${symbolName}' is not a DB statement`);
    }

    // Handle chr() function
    handleChrFunction(charCode) {
        // Numeric character codes must fit in one byte.
        if (charCode < 0 || charCode > 255) {
            throw new Error(`chr() function argument out of range (0-255): ${charCode}`);
        }
        
        return Math.floor(charCode);
    }

    // Look up symbol value
    lookupSymbol(identifier) {
        const upperName = identifier.toUpperCase();

        // Regular symbol lookup
        const symbol = this.symbols[upperName];
        if (symbol !== undefined) {
            return symbol;
        }
        
        // An identifier such as FFH or 0AH is a hex number with an H suffix
        // only when the program has no symbol with that name.
        const hexValue = this.hexSuffixValueOrNull(identifier);
        if (hexValue !== null) {
            this.assembler.hexLiterals.set(upperName, this.lineNum);
            return hexValue;
        }

        throw new Error(`Unknown symbol: '${identifier}'`);
    }

    // Parse numbers (decimal, hex, binary)
    parseNumber() {
        let numStr = '';
        let base = 10;
        
        // Handle hex prefix $
        if (this.peek() === '$') {
            this.next();
            base = 16;
            while (this.isHexDigit(this.peek())) {
                numStr += this.next();
            }
        }
        // Handle hex prefix 0x
        else if (this.peek() === '0' && this.pos + 1 < this.expr.length && this.expr[this.pos + 1].toLowerCase() === 'x') {
            this.next(); // consume '0'
            this.next(); // consume 'x'
            base = 16;
            while (this.isHexDigit(this.peek())) {
                numStr += this.next();
            }
        }
        // Handle binary prefix %
        else if (this.peek() === '%') {
            this.next();
            base = 2;
            while (this.peek() === '0' || this.peek() === '1') {
                numStr += this.next();
            }
        }
        // Handle decimal or hex suffix
        else {
            while (this.isAlphaNum(this.peek())) {
                numStr += this.next();
            }

            const hexValue = this.hexSuffixValueOrNull(numStr);
            if (hexValue !== null) {
                return hexValue;
            }
            if (!/^\d+$/.test(numStr)) {
                throw new Error(`Invalid number: ${numStr}`);
            }
        }

        if (numStr === '') {
            throw new Error('Invalid number format');
        }

        const result = parseInt(numStr, base);
        if (!Number.isSafeInteger(result)) {
            throw new Error(`Invalid number: ${numStr}`);
        }

        return result;
    }

    // Value of a hex literal written with an H suffix (FFH, 0AH); null when token is not one
    hexSuffixValueOrNull(token) {
        if (!/^[0-9A-Fa-f]+[Hh]$/.test(token)) {
            return null;
        }
        const value = parseInt(token.slice(0, -1), 16);
        if (!Number.isSafeInteger(value)) throw new Error(`Invalid number: ${token}`);
        return value;
    }

    // Helper functions
    isDigit(c) {
        return c >= '0' && c <= '9';
    }
    
    isHexDigit(c) {
        return this.isDigit(c) || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f');
    }
    
    isAlpha(c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    }
    
    isAlphaNum(c) {
        return this.isAlpha(c) || this.isDigit(c);
    }
    
    isIdentifierStart(c) {
        return this.isAlpha(c) || c === '_';
    }
    
    isIdentifierChar(c) {
        return this.isAlphaNum(c) || c === '_' || c === "'";
    }

    // === LINE PARSING METHODS ===

    /**
     * Parse a complete assembly line following the grammar:
     * line = [ white_space ] [ statement ] [ comment ] EOL
     * statement = [ code_label ] [ directive | instruction ] | constant_def
     */
    parseLine() {
        this.pos = 0; // Reset position for line parsing
        
        this.skipWhitespace();
        
        // Handle empty lines or comment-only lines
        if (this.pos >= this.expr.length || this.peek() === ';') {
            return null;
        }
        
        // Parse statement up to comment
        const statement = this.parseStatement();
        this.skipWhitespace();
        if (this.pos < this.expr.length && this.peek() !== ';') {
            throw new Error(`Unexpected character '${this.peek()}' after statement`);
        }
        return statement;
    }

    /**
     * Parse statement = [ code_label ] [ directive | instruction ] | constant_def
     */
    parseStatement() {
        let label = null;
        let mnemonic = null;
        let operands = [];

        // Try to parse an identifier (could be label or mnemonic)
        if (this.isIdentifierStart(this.peek())) {
            const identifier = this.parseIdentifier();

            this.skipWhitespace();

            // Check if it's a label (followed by colon)
            if (this.peek() === ':') {
                this.next(); // consume ':'
                label = identifier;
                this.skipWhitespace();

                // Parse mnemonic after label, if the line has one
                if (this.isIdentifierStart(this.peek())) {
                    mnemonic = this.parseIdentifier();
                }
            }
            // Check if it's an EQU statement (label EQU value)
            else if (this.peek() !== '' && this.isIdentifierStart(this.peek())) {
                const nextIdentifier = this.parseIdentifier();
                if (nextIdentifier.toUpperCase() === 'EQU') {
                    label = identifier;
                    mnemonic = nextIdentifier;
                } else {
                    // First identifier was the mnemonic, second was start of operands
                    mnemonic = identifier;
                    // Put back the second identifier as part of operands
                    this.pos -= nextIdentifier.length;
                }
            }
            // Otherwise, it's just a mnemonic
            else {
                mnemonic = identifier;
            }
        } else {
            // Invalid content that doesn't start with an identifier
            const remainingContent = this.expr.slice(this.pos).split(';')[0].trim();
            if (remainingContent.length > 0) {
                throw new Error(`Syntax error: '${remainingContent}'`);
            }
        }

        // Parse operands if we have a mnemonic and haven't hit a comment
        if (mnemonic && this.peek() !== ';') {
            this.skipWhitespace();
            if (this.pos < this.expr.length && this.peek() !== ';') {
                operands = this.parseOperands();
            }
        }

        // If we get here without finding valid syntax, it's an error
        if (!label && !mnemonic) {
            throw new Error(`Syntax error: invalid statement`);
        }

        return {
            lineNum: this.lineNum,
            label: label,
            mnemonic: mnemonic,
            operands: operands
        };
    }

    /**
     * Parse a single identifier
     */
    parseIdentifier() {
        let identifier = '';
        while (this.isIdentifierChar(this.peek())) {
            identifier += this.next();
        }
        return identifier;
    }

    /**
     * Parse operand list: operand { "," white_space operand }
     */
    parseOperands() {
        const operands = [];
        
        while (this.pos < this.expr.length && this.peek() !== ';') {
            this.skipWhitespace();
            if (this.pos >= this.expr.length || this.peek() === ';') break;
            
            const operand = this.parseOperand();
            if (operand === null || operand === '') throw new Error('Missing operand');
            operands.push(operand);
            
            this.skipWhitespace();
            if (this.peek() === ',') {
                this.next(); // consume comma
                this.skipWhitespace();
                if (this.pos >= this.expr.length || this.peek() === ';') {
                    throw new Error('Missing operand after comma');
                }
            } else {
                break; // No more operands
            }
        }
        
        return operands;
    }

    /**
     * Parse a single operand (can be register, memory ref, immediate, string literal)
     */
    parseOperand() {
        this.skipWhitespace();
        
        if (this.pos >= this.expr.length) {
            return null;
        }
        
        // Handle string literals
        if (this.peek() === '"') {
            return this.parseStringLiteral();
        }
        
        // Handle everything else (identifiers, numbers, expressions including parenthesized ones)
        // Let parseExpressionOperand handle all arithmetic expressions, including (5+3)*2
        return this.parseExpressionOperand();
    }

    /**
     * Parse string literal
     */
    parseStringLiteral() {
        const quote = this.next(); // consume opening quote
        let content = quote;
        
        while (this.pos < this.expr.length && this.peek() !== quote) {
            if (this.peek() === '\\') {
                content += this.next(); // consume backslash
                if (this.pos < this.expr.length) {
                    content += this.next(); // consume escaped character
                }
            } else {
                content += this.next();
            }
        }
        
        if (this.peek() === quote) {
            content += this.next(); // consume closing quote
        } else throw new Error('Unterminated string literal');
        
        return content;
    }

    /**
     * Parse expression operand (everything up to comma, comment, or end)
     */
    parseExpressionOperand() {
        let content = '';
        let parenDepth = 0;
        let inString = false;
        let stringChar = null;

        while (this.pos < this.expr.length) {
            const char = this.peek();

            if (inString && char === '\\') {
                content += this.next();
                if (this.pos < this.expr.length) content += this.next();
                continue;
            }
            // AF' uses an apostrophe as part of its register name, not a quote.
            if (!inString && char === "'" && /[A-Za-z0-9_]$/.test(content)) {
                content += this.next();
                continue;
            }

            // Handle string boundaries
            if (!inString && (char === '"' || char === "'")) {
                inString = true;
                stringChar = char;
                content += this.next();
                continue;
            } else if (inString && char === stringChar) {
                inString = false;
                stringChar = null;
                content += this.next();
                continue;
            } else if (inString) {
                content += this.next();
                continue;
            }

            // Stop at comment (inString is always false here due to continue above)
            if (char === ';') {
                break;
            }
            
            // Handle parentheses depth
            if (char === '(') {
                parenDepth++;
            } else if (char === ')') {
                parenDepth--;
            }
            
            // Stop at comma if we're not inside parentheses
            if (char === ',' && parenDepth === 0) {
                break;
            }
            
            content += this.next();
        }
        
        return content.trim();
    }

}

// Static utility method for loading opcodes into memory
Z80Assembler.loadOpcodesIntoMemory = function(memory, instructionDetails) {
    // Validate all blocks first so invalid input cannot leave a partially loaded program.
    for (const detail of instructionDetails) {
        if (detail.opcodes.length === 0) continue;
        Z80Assembler._validateMemoryRange(detail.startAddress, detail.opcodes.length);
        if (typeof memory.length === 'number' && detail.startAddress + detail.opcodes.length > memory.length) {
            throw new Error('Program does not fit in destination memory');
        }
    }
    instructionDetails.forEach(detail => {
        if (detail.startAddress !== null && detail.opcodes.length > 0) {
            for (let i = 0; i < detail.opcodes.length; i++) {
                memory[detail.startAddress + i] = detail.opcodes[i];
            }
        }
    });
};

// Export for Node.js if running in Node environment
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Z80Assembler;
}

// Also make available as global for browser use
if (typeof window !== "undefined") {
    window.Z80Assembler = Z80Assembler;
}
