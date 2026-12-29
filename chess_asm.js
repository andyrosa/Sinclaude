const CHESS_ASM = `; 1K Chess: 1023 bytes of code and data.
; Inspired by David Horne's "Full ZX-81 Chess in 1K", Your Computer, February 1983.
; A 0x88 board makes every edge test a single AND. Bit 3 is Black;
; bit 4 records movement, so castling needs no separate rights table.
; State shares the board's page: loading a square into L keeps H at 0x20.
BOARD EQU 0x2000
SIDE EQU BOARD + 128
EP EQU SIDE + 1
FROM EQU EP + 1
TO EQU FROM + 1
PROMOTION EQU TO + 1
BEST_SCORE EQU PROMOTION + 1
BEST_FROM EQU BEST_SCORE + 1
BEST_TO EQU BEST_FROM + 1
BEST_PROMOTION EQU BEST_TO + 1
TARGET EQU BEST_PROMOTION + 1
BACKUP EQU 0x2100
MOVES EQU 0x2200

ORG 0
CHESS_START:
    ld hl, 60000
    ld de, 60001
    ld bc, 767
    ld (hl), ' '
    ldir
    ld hl, BOARD ; Screen LDIR left BC zero; B=0 clears all 256 bytes of page 0x20.
CLEAR_BOARD:
    ld (hl), c
    inc l
    djnz CLEAR_BOARD
    ld de, BACK_RANK
    ld b, 8
INIT_PIECE:
    ld l, c
    ld a, (de)
    ld (hl), a
    set 4, l
    ld (hl), 1
    set 6, l
    set 5, l
    or 8
    ld (hl), a
    res 4, l
    ld (hl), 9
    inc de
    inc c
    djnz INIT_PIECE
    ld hl, 60001
    ld b, c
INIT_FILES:
    ld a, '9'
    add a, b
    ld (hl), a
    inc l
    djnz INIT_FILES
    ex de, hl
    ld de, 60288
    ld c, 10
    ldir
    ld e, 0xc0
    ld c, 8
    ldir
MAIN:
    call DRAW
    call SEARCH
    ld l, 133
    ld a, (hl)
    or a
    jr z, GAME_OVER
    ld l, 128
    bit 3, (hl)
    jr nz, INPUT_RESET
    call BEST_MOVE
    jr MAIN
INPUT_RESET:
    ; Escape abandons nested square reads, including any saved file character.
    ld sp, 65534
    xor a
    jr SET_STATUS
BAD_INPUT:
    ld a, '?'
SET_STATUS:
    ld (60324), a
DRIVER:
    ld hl, 60324
    ld b, 4
CLEAR_INPUT:
    dec hl
    ld (hl), '-'
    djnz CLEAR_INPUT
    call READ_SQUARE
    ld e, a
    call READ_SQUARE
    ld hl, PROMOTION
    ld (hl), 5
    dec l
    ld (hl), a
    dec l
    ld (hl), e
    call GEN_MOVES
    jr z, BAD_INPUT
    ld a, (TO)
    ld c, b
    ld b, 0
    cpir
    jr nz, BAD_INPUT
HUMAN_TRY:
    call TRY_MOVE
    ; LDIR preserves carry, so restoring the trial preserves the legality result.
    call RESTORE_TRIAL
    jr c, BAD_INPUT
    call IS_PROMOTION
    jr nz, HUMAN_COMMIT
    ld hl, 60324
    ld (hl), 'P'
    ld bc, 4*256+'1'
    call KEY
    cpl
    add a, 6
    ld (PROMOTION), a
HUMAN_COMMIT:
    call MAKE
    jr MAIN
GAME_OVER:
    call CHECK
    ld hl, DRAW_TEXT
    ld c, 4 ; SEARCH and CHECK leave B zero.
    jr nc, SHOW_RESULT
    add hl, bc
SHOW_RESULT:
    ld de, 60320
    ldir
NO_MOVE:
    jr NO_MOVE

READ_SQUARE:
    ld bc, 8*256+'A'
    call KEY
    ld d, a
    ld c, '1'
    call KEY
    rlca
    rlca
    rlca
    rlca
    add a, d
    ret
KEY:
    ; Port 5 consumes a decoded ZX81 keypress; 255 means the queue is empty.
    ; Original ZX81: SLOW mode updates two-byte LAST_K ($4025). For a valid
    ; key, load LAST_K into BC, call ROM $07BD, then read the character at (HL).
    in a, (5)
    cp 227 ; Escape
    jp z, INPUT_RESET
    sub c
    cp b
    jr nc, KEY
    add a, c
    ld (hl), a
    inc hl
    sub c
    ret

DRAW:
    ld de, 60032
    ld c, 7
DRAW_ROW:
    ld a, c
    rrca
    rrca
    rrca
    rrca
    and 7
    add a, '1'
    ld (de), a
    inc de
DRAW_SQUARE:
    ld h, 32
    ld l, c
    ld b, (hl)
    ld a, b
    and 7
    ld hl, GLYPHS
    add a, l
    ld l, a
    ld a, (hl)
    bit 3, b
    jr z, DRAW_PUT
    or 128
DRAW_PUT:
    ld (de), a
    inc de
    dec c
    ; File 0 decrements to 0x_F, setting bit 3 to end the 8-square row without B.
    bit 3, c
    jr z, DRAW_SQUARE
    ld hl, 23
    add hl, de
    ex de, hl
    ld a, c
    add a, 24
    ld c, a
    jp p, DRAW_ROW
    ret

GEN_MOVES:
    call GENERATE
    ld hl, MOVES
    ld b, e
    inc b
    dec b
    ret

PAWN:
    ld bc, 0x2010
    bit 3, (hl)
    jr z, PAWN_DIRECTION
    ld bc, 0x50f0
PAWN_DIRECTION:
    ld a, l
    add a, c
    ld d, a
    call EMPTY
    jr nz, PAWN_CAPTURES
    call APPEND
    and 0x70
    cp b
    jr nz, PAWN_CAPTURES
    ld a, d
    add a, c
    call EMPTY
    call z, APPEND
PAWN_CAPTURES:
    dec d
    ld b, 2
PAWN_CAPTURE:
    call READ_EP
    cp d
    call z, APPEND_D
    call nz, CAPTURE_D
PAWN_NEXT:
    inc d
    inc d
    djnz PAWN_CAPTURE
    ret
EMPTY:
    ld l, a
    and 0x88
    ret nz
    or (hl)
    ld a, l
    ret

; E counts candidate destinations; CHECK tests attacks without a move list.
GENERATE:
    ld e, 0
    ld hl, FROM
    ld l, (hl)
    call SAME_SIDE
    ret nz
    ld a, (hl)
    and 7
    ret z
    dec a
    jr z, PAWN
    ld bc, 0x0801
    ld hl, DIRECTIONS + 8
    dec a
    jr z, GEN_DIRECTION
    ld hl, DIRECTIONS
    sub 4
    jr z, GEN_DIRECTION
    ld c, 7
    inc a
    jr z, GEN_DIRECTION
    ld b, 4
    inc a
    jr z, GEN_DIRECTION
    ld hl, DIRECTIONS + 4
GEN_DIRECTION:
    ld a, (FROM)
    push bc
GEN_RAY:
    add a, (hl)
    ld d, a
    push hl
    call CAPTURE_D
    pop hl
    jr nc, GEN_STOP
    call APPEND_D
    dec c
    jr nz, GEN_RAY
GEN_STOP:
    pop bc
    inc hl
    djnz GEN_DIRECTION
CASTLES:
    ld hl, FROM
    ld l, (hl)
    ld d, l
    ld a, (hl)
    and 23
    cp 6
    ret nz
    call CHECK
    ret c
    ld bc, 0x0103
    call CASTLE_ONE
    ld bc, 0xfffc
CASTLE_ONE:
    ld a, d
    add a, c
    ld l, a
    ld a, (SIDE)
    or 4
    cp (hl)
    ret nz
CASTLE_EMPTY:
    ld a, l
    sub b
    ld l, a
    cp d
    jr z, CASTLE_SAFE
    ld a, (hl)
    or a
    ret nz
    jr CASTLE_EMPTY
CASTLE_SAFE:
    ; Vacate E before probing transit/destination to expose sliding attacks.
    ld c, (hl)
    ld (hl), 0
    ld a, l
    add a, b
    call ATTACK
    jr c, CASTLE_RESTORE
    ld a, l
    add a, b
    add a, b
    ld d, a
    call ATTACK
    call nc, APPEND_D
CASTLE_RESTORE:
    ld d, l
    ld (hl), c
    ret

READ_EP:
    ; EP=0 means no target; map 0 to off-board 9 so square a1 (0) never matches.
    ld a, (EP)
    or a
    ret nz
    ld a, 9
    ret
SAME_SIDE:
    ld a, (SIDE)
    xor (hl)
    and 8
    ret
CAPTURE_D:
    ld a, d
    and 0x88
    ret nz
    ld l, d
    ld h, 32
    ld a, (hl)
    cp 1
    ret c
    and 7
    xor 6
    ret z
    call SAME_SIDE
    ret z
APPEND_D:
    ld a, d
APPEND:
    push hl
    ld h, 34
    ld l, e
    ld (hl), a
    ; 16-bit INC preserves Z and C while E stays below 28 moves per piece.
    inc de
    pop hl
    ret

; Reverse rays test attacks directly; pawn pushes and castling are never attacks.
FLIP_CHECK:
    call FLIP
CHECK:
    ld hl, SIDE
    ld a, (hl)
    or 6
    ld l, 0
CHECK_KING:
    xor (hl)
    and 15
    jr z, KING_FOUND
    xor (hl)
    inc l
    jr CHECK_KING
KING_FOUND:
    ld a, l
ATTACK:
    ld (TARGET), a
    push bc
    push de
    push hl
    ld de, DIRECTIONS
    ld b, 16
ATTACK_DIRECTION:
    ; Mask bits 0..6 accept BlackP, WhiteP, N, B, R, Q, K; bit 7 marks sliders.
    ld c, 4
    ld a, b
    sub 9
    jr c, ATTACK_START
    ld c, 0xf0
    bit 2, a
    jr nz, ATTACK_START
    rra
    add a, 0xe9
    ld c, a
ATTACK_START:
    ld hl, TARGET
    ld l, (hl)
ATTACK_RAY:
    ld a, (de)
    add a, l
    ld l, a
    and 0x88
    jr nz, ATTACK_NEXT
    ld a, (hl)
    or a
    jr nz, ATTACK_HIT
    ld a, c
    and 0xb8
    ld c, a
    jr nz, ATTACK_RAY
    jr ATTACK_NEXT
ATTACK_HIT:
    call SAME_SIDE
    jr z, ATTACK_NEXT
    ld a, (hl)
    and 15
    cp 9
    jr z, ATTACK_TEST
    inc a
ATTACK_TEST:
    ld l, a
    ld a, c
ATTACK_SHIFT:
    rrca
    dec l
    jr nz, ATTACK_SHIFT
    jr c, ATTACK_RETURN
ATTACK_NEXT:
    inc de
    djnz ATTACK_DIRECTION
    or a
ATTACK_RETURN:
    pop hl
    pop de
    pop bc
    ret

MAKE_PAWN:
    call READ_EP
    cp e
    jr nz, MAKE_PROMOTION
    ld a, e
    xor l
    and 7
    xor l
    ld c, l
    ld l, a
    ld (hl), b
    ld l, c
MAKE_PROMOTION:
    call IS_PROMOTION
    jr nz, MAKE_DOUBLE
    ld a, (de)
    dec a
    ld b, a
    ld a, (PROMOTION)
    or b
    ld (de), a
MAKE_DOUBLE:
    ld a, e
    sub l
    and 31
    jr nz, MAKE_DONE
    ld a, e
    add a, l
    rra
    jr SAVE_EP
BEST_MOVE:
    ld hl, BEST_FROM
    ld de, FROM
    call COPY_3
MAKE:
    ld hl, BOARD
    ld de, BACKUP
    call COPY_130 ; Leaves HL at BOARD + 130 = FROM and B zero.
    ld a, (hl)
    inc l
    ld e, (hl)
    ld d, h
    ld l, a
    ld c, (hl)
    ld (hl), b ; LDIR left B zero, saving an immediate byte.
    ld a, c
    or 16
    ld (de), a
    ld a, c
    and 7
    dec a
    jr z, MAKE_PAWN
    cp 5
    jr nz, MAKE_DONE
    ld a, e
    sub l
    cp 254
    jr z, MAKE_CASTLE
    cp 2
    jr nz, MAKE_DONE
    ld b, 7
MAKE_CASTLE:
    ld a, e
    add a, l
    rra
    ld e, a
    ld a, l
    and 0x70
    or b
    ld l, a
    ld a, (hl)
    or 16
    ld (de), a
MAKE_DONE:
    xor a
    ld (hl), a
SAVE_EP:
    ld (EP), a
FLIP:
    ld hl, SIDE
    ld a, (hl)
    xor 8
    ld (hl), a
    ret
IS_PROMOTION:
    ld a, (TO)
    add a, 0x10
    and 0x60
    ret nz
    push hl
    ld hl, FROM
    ld l, (hl)
    inc h
    ld a, (hl)
    and 7
    dec a
    pop hl
    ret
RESTORE_TRIAL:
    ld hl, BACKUP
    ld de, BOARD
COPY_130:
    ld bc, 130
    ldir
    ret
TRY_MOVE:
    call MAKE
    jp FLIP_CHECK

SEARCH:
    xor a
    ld (BEST_SCORE), a
    ld (FROM), a
SEARCH_FROM:
    call GEN_MOVES
    jr z, SEARCH_NEXT
SEARCH_TO:
    push bc
    push hl
    ld l, (hl)
    ld h, 5
    ld (TO), hl
SEARCH_PROMOTION:
    call TRY_MOVE
    call nc, SCORE
    call RESTORE_TRIAL
    call IS_PROMOTION
    jr nz, SEARCH_DESTINATION
    ld hl, PROMOTION
    dec (hl)
    ld a, (hl)
    dec a
    jr nz, SEARCH_PROMOTION
SEARCH_DESTINATION:
    pop hl
    pop bc
    inc hl
    djnz SEARCH_TO
SEARCH_NEXT:
    ld hl, FROM
    ld a, (hl)
    ; Increment and skip each off-board half-rank.
    add a, 9
    and 247
    ld (hl), a
    jp p, SEARCH_FROM
    ret

; Strategy:
; - Reward capturing valuable pieces.
; - Reward promotion to stronger pieces.
; - Penalize landing on an attacked square.
; - Give a bonus for checking the king.
; - Develop pawns, knights and bishops toward the centre.
; It chooses the highest score; ties favor the first move found.
; It doesn't examine the opponent's replies or plan combinations.
; It's a small, immediate-gain strategy designed to save bytes.
SCORE:
    ld hl, TO
    ld l, (hl)
    ld e, l
    inc h
    call VALUE
    add a, 64
    ld c, a
    dec h
    call VALUE
    ld b, a
    call IS_PROMOTION
    jr nz, SCORE_POSITION
    ld a, c
    add a, b
    sub 4
    ld c, a
SCORE_POSITION:
    ld a, b
    cp 20
    jr nc, SCORE_ATTACK
    ; C3-F6 earns 1, the four middle squares earn 2. The 0x88 coordinates
    ; let both axes share each mask; first movement adds 1, below a pawn's 4.
    ld a, l
    add a, 0x22
    cpl
    and 0x44
    jr nz, SCORE_DEVELOP
    inc c
    ld a, l
    add a, 0x11
    and 0x22
    jr nz, SCORE_DEVELOP
    inc c
SCORE_DEVELOP:
    ld l, 130
    ld l, (hl)
    inc h
    bit 4, (hl)
    jr nz, SCORE_ATTACK
    inc c
SCORE_ATTACK:
    ld a, e
    call ATTACK
    jr nc, SCORE_CHECK
    ld a, c
    sub b
    ld c, a
SCORE_CHECK:
    call FLIP_CHECK
    ld a, c
    jr nc, SCORE_KEEP
    add a, 8
SCORE_KEEP:
    ld hl, BEST_SCORE
    cp (hl)
    ret c
    ret z
    ld (hl), a
    ex de, hl
    inc e
    ld hl, FROM
COPY_3:
    ld bc, 3
    ldir
    ret
VALUE:
    push hl
    ld a, (hl)
    and 7
    ld hl, VALUES
    add a, l
    ld l, a
    ld a, (hl)
    pop hl
    ret
BACK_RANK:
    db 4,2,3,5,6,3,2,4
HELP:
    db "BLACK E7E5"
PROMOTION_HELP:
    db "1Q2R3B4N"
DIRECTIONS:
    db 255,1,240,16,239,241,15,17,223,225,238,242,14,18,31,33
GLYPHS:
    db '.', 'P', 'N', 'B', 'R', 'Q', 'K'
VALUES:
    db 0,4,12,12,20,36,40
DRAW_TEXT:
    db "DRAW"
MATE_TEXT:
    db "MATE"
END_CODE:
`;

if (typeof window !== 'undefined') window.CHESS_ASM = CHESS_ASM;
if (typeof module !== 'undefined' && module.exports) module.exports = CHESS_ASM;
