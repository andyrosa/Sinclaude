// BUG HUNT: a first-person shooter inside a Sinclair computer's memory. JavaScript only
// turns the art, maps and trigonometry tables into Z80 data; ray casting, sprites, pursuit
// and sound all execute inside the emulated CPU.
const BUG_HUNT_ASM = (() => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const duration = isNode ? require('./constants_and_css_vars.js').encodeBeepDuration : encodeBeepDuration;
  const charset = isNode ? require('./zx81_charset.js') : ZX81;

  const bytes = values => Array.from({ length: Math.ceil(values.length / 16) },
    (_, line) => '  DB ' + values.slice(line * 16, line * 16 + 16).join(',')).join('\n');
  const words = values => Array.from({ length: Math.ceil(values.length / 8) },
    (_, line) => '  DEFW ' + values.slice(line * 8, line * 8 + 8).join(',')).join('\n');

  // --- Pixels ---
  // The renderer works in 64 columns of 44 pixels, one byte each.
  const WHITE = 0, GREY = 1, BLACK = 2, CLEAR = 3;
  const SHADES = { 'o': WHITE, '+': GREY, '#': BLACK, '.': CLEAR };

  // A character cell shows either four black or white quarters, or an upper and a lower half
  // in any of three shades. This table picks the closest character for every group of four
  // pixels, indexed by top-left + 4*top-right + 16*bottom-left + 64*bottom-right.
  const characterTable = (() => {
    const quarters = [0, 1, 2, 3, 4, 5, 6, 7, 135, 134, 133, 132, 131, 130, 129, 128];
    const candidates = quarters.map((code, mask) =>
      ({ code, shades: [1, 2, 4, 8].map(bit => mask & bit ? BLACK : WHITE) }));
    for (const [code, upper, lower] of [[8, GREY, GREY], [9, WHITE, GREY], [10, GREY, WHITE],
      [137, BLACK, GREY], [138, GREY, BLACK]]) {
      candidates.push({ code, shades: [upper, upper, lower, lower] });
    }
    return Array.from({ length: 256 }, (_, index) => {
      const wanted = [0, 2, 4, 6].map(shift => Math.min(index >> shift & 3, BLACK));
      const error = ({ shades }) => shades.reduce((sum, shade, i) => sum + (shade - wanted[i]) ** 2, 0);
      return candidates.reduce((best, next) => error(next) < error(best) ? next : best).code;
    });
  })();

  const ART_SIZE = 16;
  const columnMajor = rows => {
    if (rows.length !== ART_SIZE || rows.some(row => row.length !== ART_SIZE)) {
      throw new Error(`Bug Hunt art must be ${ART_SIZE}x${ART_SIZE}:\n${rows.join('\n')}`);
    }
    return Array.from({ length: ART_SIZE * ART_SIZE }, (_, i) => SHADES[rows[i % ART_SIZE][i >> 4]]);
  };
  // A white outline keeps a black creature visible in front of a black wall.
  const outlined = rows => rows.map((row, y) => Array.from(row, (texel, x) => {
    if (texel !== '.') return texel;
    const neighbours = [[0, -1], [0, 1], [-1, 0], [1, 0]].map(([dx, dy]) => (rows[y + dy] || '')[x + dx]);
    return neighbours.some(near => near === '#' || near === '+') ? 'o' : '.';
  }).join(''));
  const mirrored = rows => rows.map(row => Array.from(row).reverse().join(''));

  const textures = {
    brick: Array.from({ length: 16 }, (_, y) => Array.from({ length: 16 }, (_, x) =>
      y > 0 && y < 15 && (y % 4 === 3 || (x + (y >> 2) % 2 * 4) % 8 === 7) ? 'o' : '#').join('')),
    circuit: [
      '################',
      '#oooooo#####oo##',
      '######o#####oo##',
      '##oo##o#########',
      '##oo##ooooooooo#',
      '##############o#',
      '#ooooooooo####o#',
      '#o#######o####o#',
      '#o##oo###oooooo#',
      '#o##oo##########',
      '#o##########oo##',
      '#oooooo#####oo##',
      '######o#########',
      '##oo##ooooooooo#',
      '##oo############',
      '################',
    ],
    memory: [
      '################',
      '#ooo##o##ooo##o#',
      '#o#o#oo##o#o#oo#',
      '#o#o##o##o#o##o#',
      '#ooo##o##ooo##o#',
      '################',
      '##o##ooo##o##oo#',
      '#oo##o#o#oo###o#',
      '##o##o#o##o###o#',
      '##o##ooo##o###o#',
      '################',
      '#ooo#ooo##o##ooo',
      '#o#o#o#o#oo##o#o',
      '#o#o#o#o##o##o#o',
      '#ooo#ooo##o##ooo',
      '################',
    ],
    plain: Array(16).fill('#'.repeat(16)),
    door: [
      '################',
      '#oooooooooooooo#',
      '#o############o#',
      '#o#oooooooooo#o#',
      '#o#o########o#o#',
      '#o#o#oooooo#o#o#',
      '#o#o#o####o#o#o#',
      '#o#o#o#oo#o#o#o#',
      '#o#o#o#oo#o#o#o#',
      '#o#o#o####o#o#o#',
      '#o#o#oooooo#o#o#',
      '#o#o########o#o#',
      '#o#oooooooooo#o#',
      '#o############o#',
      '#oooooooooooooo#',
      '################',
    ],
    exit: [
      '################',
      '#oooooooooooooo#',
      '#oooooooooooooo#',
      '#o###o#o#o###oo#',
      '#o#o#o#o#o#o#oo#',
      '#o##oo#o#o#o#oo#',
      '#o#o#o#o#o#o#oo#',
      '#o#o#o###o#o#oo#',
      '#oooooooooooooo#',
      '#ooooooo#oooooo#',
      '#ooooooo##ooooo#',
      '#oo########oooo#',
      '#oo#########ooo#',
      '#oo########oooo#',
      '#ooooooo##ooooo#',
      '################',
    ],
  };
  // In a map, each letter of WALLS is the wall whose number is the letter's position plus 1.
  // No map uses the plain wall: the renderer shows it instead of a distant wall, whose
  // texture would be finer than the pixels.
  const WALLS = '#%= DX';
  const DOOR = 5, EXIT = 6;

  const bug = legs => [
    '................',
    '................',
    '................',
    '................',
    '...#........#...',
    '....#......#....',
    '.....######.....',
    '....#oo##oo#....',
    '....#o#oo#o#....',
    ...legs[0],
    '..#+##+##+##+#..',
    ...legs[1],
    '...###+##+###...',
    ...legs[2],
  ];
  const sprites = {
    bug_0: bug([['#..##########..#', '.##+##+##+##+##.'], ['..############..'], ['.#..########..#.', '#....#....#....#']]),
    bug_1: bug([['...##########...', '..#+##+##+##+#..'], ['################'], ['#...########...#', '..##........##..']]),
    loop_0: [
      '................',
      '.....######.....',
      '...##########...',
      '..###......###..',
      '..##...........#',
      '.##....##...####',
      '.##..##oo##.###.',
      '.##.#oo##oo#.#..',
      '.##.#oo##oo#.##.',
      '.##..##oo##..##.',
      '.##....##....##.',
      '..##........##..',
      '..###......###..',
      '...##########...',
      '.....######.....',
      '................',
    ],
    goto_0: [
      '................',
      '......####......',
      '....########....',
      '...##oo##oo##...',
      '...#oooo#ooo#...',
      '...#o##o#o#o#...',
      '...##oo##oo##...',
      '...##########...',
      '...###oooo###...',
      '...##o####o##...',
      '...##########...',
      '...##########...',
      '...##########...',
      '...##.####.##...',
      '...#...##...#...',
      '................',
    ],
    wobble_0: [
      '................',
      '##############..',
      '#++++++++++++##.',
      '#+##++++++##+###',
      '#++##++++##++###',
      '#+ooo#++#ooo+###',
      '#+o##o++o##o+###',
      '#+oooo++oooo+###',
      '#++++++++++++###',
      '#+##########+###',
      '#+#o#o#o#o##+###',
      '#+##########+###',
      '#+#o#o#o#o##+###',
      '#+##########+##.',
      '##############..',
      '.###......###...',
    ],
    shot_0: [
      ...Array(5).fill('................'),
      '......####......',
      '.....#oooo#.....',
      '....#oo##oo#....',
      '....#o#oo#o#....',
      '....#oo##oo#....',
      '.....#oooo#.....',
      '......####......',
      ...Array(4).fill('................'),
    ],
    boom_0: [
      '................',
      '................',
      '.......#........',
      '...#...#...#....',
      '....#.....#.....',
      '......###.......',
      '.....#+++#......',
      '.##.#++o++#.##..',
      '....#+ooo+#.....',
      '.....#+o+#......',
      '......###.......',
      '....#.....#.....',
      '...#...#...#....',
      '.......#........',
      '................',
      '................',
    ],
    boom_1: [
      '#......#.......#',
      '.#............#.',
      '..#....#.....#..',
      '................',
      '....+.....+.....',
      '................',
      '..+...........+.',
      '#..............#',
      '................',
      '..+...........+.',
      '................',
      '....+.....+.....',
      '................',
      '..#....#.....#..',
      '.#............#.',
      '#......#.......#',
    ],
    chip_0: [
      ...Array(9).fill('................'),
      '..#..#..#..#....',
      '.############...',
      '.#oooooooooo#...',
      '.#o##oo#o#oo#...',
      '.#oooooooooo#...',
      '.############...',
      '..#..#..#..#....',
    ],
    tape_0: [
      ...Array(8).fill('................'),
      '..############..',
      '..#oooooooooo#..',
      '..#oooooooooo#..',
      '..#o##o++o##o#..',
      '..#o##o++o##o#..',
      '..#oooooooooo#..',
      '..##o######o##..',
      '..############..',
    ],
  };
  const lowered = rows => ['................', ...rows.slice(0, 15)];
  sprites.loop_1 = mirrored([...sprites.loop_0].reverse());
  sprites.goto_1 = lowered(sprites.goto_0);
  sprites.wobble_1 = lowered(sprites.wobble_0);
  for (const name of ['shot', 'chip', 'tape']) sprites[`${name}_1`] = sprites[`${name}_0`];

  // --- Things that live in the maps ---
  // `spacing` is the number of frames between two attacks. Speeds are in 1/256 cell per frame.
  const kinds = [
    { name: 'bug', letter: 'b', health: 2, speed: 3, bite: 1, fixed: 'SYNTAX BUG FIXED' },
    { name: 'loop', letter: 'l', health: 1, speed: 7, bite: 1, fixed: 'INFINITE LOOP BROKEN' },
    { name: 'goto', letter: 'g', health: 3, speed: 4, bite: 2, fixed: 'GOTO REMOVED' },
    { name: 'wobble', letter: 'W', health: 16, speed: 3, bite: 3, fixed: 'THE WOBBLE HOLDS STILL' },
    { name: 'shot' }, { name: 'boom' }, { name: 'chip', letter: 'c' }, { name: 'tape', letter: 't' },
  ];
  const kindNumber = Object.fromEntries(kinds.map(({ name }, i) => [name.toUpperCase(), i + 1]));
  const bugKinds = kinds.filter(kind => kind.health);
  const START_CODE = 32, THING_CODE = 16;

  const levels = [
    { name: 'THE DISPLAY FILE', map: [
      '################',
      '#...#......#...#',
      '#P..#......#.b.#',
      '#...D..b...D...#',
      '#...#......#..t#',
      '#####......#####',
      '#c..%%%%D%%%%..#',
      '#...%......%...#',
      '#.b.D..==..D.l.#',
      '#...%..==..%...#',
      '#####......#####',
      '#.t.#..b...#..c#',
      '#...D......D.b.#',
      '#...#......#...#',
      '#...####X###...#',
      '################',
    ] },
    { name: 'THE CALCULATOR STACK', map: [
      '================',
      '=P.....=......t=',
      '=.====.=.====..=',
      '=.=..=.D.=..=.g=',
      '=.=c.D.=.=t.D..=',
      '=.====.=.====..=',
      '=..l...=....l..=',
      '===D########D###',
      '#.......#......#',
      '#.=.=.=.D.%%%%.#',
      '#...l...#.%c.%.#',
      '#.=.=.=.#.%.g%.#',
      '#.......#.%D%%.#',
      '#.g.....#......#',
      '#..t....####X###',
      '################',
    ] },
    { name: 'THE EDGE CONNECTOR', map: [
      '%%%%%%%%%%%%%%%%',
      '%P..%..t.....c.%',
      '%...D..........%',
      '%...%..=....=..%',
      '%%D%%..........%',
      '%...%.....W....%',
      '%.g.%..........%',
      '%...%..=....=..%',
      '%c.t%..........%',
      '%%D%%..........%',
      '#...%%%%D%%%%%%%',
      '#...#......l...#',
      '#.b.D..b.......#',
      '#...#......###.#',
      '#..t#.t.c..X...#',
      '################',
    ] },
  ];
  const mapBytes = ({ name, map }) => map.flatMap(row => {
    if (row.length !== 16 || map.length !== 16) throw new Error(`Bug Hunt map is not 16x16: ${name}`);
    return Array.from(row, letter => {
      if (letter === '.') return 0;
      if (letter === 'P') return START_CODE;
      if (WALLS.includes(letter)) return WALLS.indexOf(letter) + 1;
      const kind = kinds.findIndex(candidate => candidate.letter === letter);
      if (kind < 0) throw new Error(`Bug Hunt map ${name} has an unknown letter: ${letter}`);
      return THING_CODE + kind + 1;
    });
  });

  // --- Trigonometry ---
  // 1024 angle units make a circle, 0 is east, and angles grow clockwise because map rows
  // grow southward. A fraction of 1.0 is stored as 255/256.
  const quarterSine = Array.from({ length: 257 }, (_, i) =>
    Math.min(255, Math.round(256 * Math.sin(i * Math.PI / 512))));
  // The distance between two grid lines along a ray. The cap for a parallel ray must exceed any
  // distance in the map, yet leave room to add one to another without overflowing 16 bits.
  const PARALLEL_SPACING = 230 * 256;
  const quarterSpacing = Array.from({ length: 257 }, (_, i) =>
    Math.min(PARALLEL_SPACING, Math.round(256 / Math.sin(i * Math.PI / 512 || 1e-9))));
  const WALL_PIXELS = 48; // height of a wall one cell away, and the focal length in pixels
  const columnRadians = Array.from({ length: 64 }, (_, column) => Math.atan((column - 31.5) / WALL_PIXELS));
  const columnAngles = columnRadians.map(angle => Math.round(angle * 512 / Math.PI) & 1023);
  const columnCosines = columnRadians.map(angle => Math.round(256 * Math.cos(angle)) - 1);

  // --- Text ---
  const END = 255;
  const string = (text, inverse = 0) => '  DB ' + [...charset.encode(text).map(code => code | inverse), END].join(',');
  const centred = (row, text) => {
    if (text.length > 32) throw new Error(`Bug Hunt text exceeds the screen width: ${text}`);
    return `  DEFW SCREEN+${row * 32 + (32 - text.length >> 1)}\n${string(text)}`;
  };
  const page = (...lines) => lines.map(([row, text]) => centred(row, text)).join('\n') + '\n  DEFW 0';
  const INVERSE = 128;
  const statusLine = ' MEMORY 00K   POKES 00  BUGS 00 ';

  const bigFont = {
    B: ['####.', '#...#', '####.', '#...#', '#...#', '#...#', '####.'],
    U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.####'],
    H: ['#...#', '#...#', '#####', '#...#', '#...#', '#...#', '#...#'],
    N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
    T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
    ' ': Array(7).fill('...'),
  };
  // Column-major overlays, stored with their height so that one routine draws all of them.
  const overlay = rows => bytes(Array.from({ length: rows[0].length * rows.length },
    (_, i) => SHADES[rows[i % rows.length][Math.floor(i / rows.length)]]));
  const titleRows = (() => {
    const text = Array.from({ length: 7 }, (_, row) => Array.from('BUG HUNT', letter => bigFont[letter][row]).join('.'));
    const width = text[0].length;
    const inner = [' '.repeat(width), ...text, ' '.repeat(width)].map(row => ` ${row} `.replace(/[ .]/g, 'o'));
    return ['#'.repeat(width + 4), ...inner.map(row => `#${row}#`), '#'.repeat(width + 4)];
  })();
  const gunRows = [
    '......####......',
    '.....#oooo#.....',
    '.....#o##o#.....',
    '.....#o##o#.....',
    '.....#oooo#.....',
    '....########....',
    '....#++++++#....',
    '...##++##++##...',
    '...#+++##+++#...',
    '..##++++++++##..',
    '..#+++####+++#..',
    '.##++######++##.',
    '.#+++######+++#.',
    '##+++######+++##',
  ];
  const flashRows = [
    '...#...##...#...',
    '....#.#oo#.#....',
    '..#..#oooo#..#..',
    '...##oooooo##...',
    '.##ooo++++ooo##.',
    '...##o++++o##...',
    '..#..#oooo#..#..',
  ];

  // --- Music: In the Hall of the Mountain King, Edvard Grieg (1875) ---
  // An octave or two above the score, where the 10 Hz pitch steps are close to in tune. Each
  // letter lasts an eighth note, and '-' extends the note before it.
  const pitch = { R: 0, b: 490, C: 550, D: 590, E: 660, e: 700, F: 740, g: 830, A: 880, a: 930, B: 990, c: 1110, d: 1170,
    n: 520, 1: 250, 2: 370, 3: 350, 4: 330, 5: 280, 6: 230 };
  const themes = [
    ['bCDEFDF-eCe-EnE-', '1-2-1-2-3-2-4-2-'],
    ['bCDEFDFBAFDFA---', '1-2-1-2-1-2-1-2-'],
    ['bCDEFDF-eCe-EnE-', '1-2-1-2-3-2-4-2-'],
    ['bCDEFDFBAFDFA---', '1-2-1-2-1-2-1-2-'],
    ['FgaBcac-dad-cac-', '2-5-2-5-6-5-2-5-'],
    ['FgaBcac-dad-c---', '2-5-2-5-6-5-2-5-'],
  ];
  const score = themes.map(([melody, bass]) => bytes(Array.from(melody, (note, i) =>
    [note === '-' ? 0 : pitch[note] / 10, bass[i] === '-' ? 0 : pitch[bass[i]] / 10]).flat())).join('\n');
  // A sound effect is a list of pitch / 10 Hz, volume, encoded duration and frames to the next note.
  const effect = notes => bytes([...notes.flatMap(([hz, volume, ms, frames]) => [hz / 10, volume, duration(ms), frames]), 0]);

  const multiplyStep = Array.from({ length: 8 }, (_, bit) => `  ADD HL,HL
  RLA
  JR NC,multiply_${bit}
  ADD HL,DE
  ADC A,0
multiply_${bit}:`).join('\n');
  const spriteOrder = kinds.flatMap(({ name }) => [`${name}_0`, `${name}_1`]);
  const kindTable = (field) => `  DB 0,${bugKinds.map(kind => kind[field]).join(',')}`;

  return `; BUG HUNT - a first-person shooter in ZX81 characters
; You are loose inside a computer's memory. Fix every bug, then RUN for the exit.
;
; W/S or up/down: walk.  A/D or left/right: turn.  Q/E: step sideways.
; Space: POKE.  M: map.  N: music.  P: pause.  Doors open by themselves.
; Hold W, then also hold A or D to walk in a curve; tap Space to POKE while walking.
; Your health is your memory: 16K when full. Chips restore 4K, tapes hold 15 POKEs.
;
; How a frame is drawn:
;   1. cast_walls sends one ray per pixel column through the 16x16 map, stepping from
;      grid line to grid line, and draws a textured column 48/distance pixels high.
;   2. draw_things projects each creature and draws the columns nearer than the wall.
;   3. show turns every group of 2x2 pixels into the closest ZX81 character.
; Distances and positions are 8.8 fixed point: the high byte counts map cells.
; Instruction operands that a routine overwrites have labels ending in _op.

SCREEN EQU 60000
MESSAGE_ROW EQU SCREEN+23*32
STATUS_ROW EQU SCREEN+22*32

; Tables that build_tables fills at the start. Pages are 256 bytes.
WALL_PAGE EQU 74H
PLAIN_ART EQU WALL_PAGE+${2 * Object.keys(textures).indexOf('plain')}
DOOR_ART EQU WALL_PAGE+${2 * (DOOR - 1)}
SINE EQU 8A00H
SPACING EQU 9000H
HEIGHT EQU 9A00H
STEP EQU 0A200H
FIRST EQU 0AA00H
HALF EQU 0B200H
; Working memory
MAP_PAGE EQU 0B6H
DOOR_PAGE EQU 0B7H
DISTANCE_PAGE EQU 0B8H
QUEUE_PAGE EQU 0B9H
PIXELS EQU 0C000H
WALL_DEPTH EQU 0E000H
THINGS EQU 0E100H
THINGS_END EQU THINGS+20*16
IN_VIEW EQU 0E300H
DOORS EQU 0E340H
; A pixel column takes 64 bytes: 8 spare rows, 44 visible rows, 12 spare rows. The spare
; rows are white and slide into view when the picture shakes.
MIDDLE EQU 8+22

; Fields of a thing, a 16-byte record addressed by IX
KIND EQU 0
XPOS EQU 1
YPOS EQU 3
HEALTH EQU 5
TARGET EQU 6
TIMER EQU 7
AWAKE EQU 8
FLASH EQU 9
SPIT_WAIT EQU 10
SEEN EQU 11
DEPTH EQU 12
SIDEWAYS EQU 14
${Object.entries(kindNumber).map(([name, number]) => `${name} EQU ${number}`).join('\n')}
FULL_MEMORY EQU 16
POKE_FRAMES EQU 14
NO_KEY EQU 255

ORG 0
  JP start

ORG 38H
; The display raises an interrupt with each refresh, up to 60 times a second. Counting time and playing sound here
; keeps both steady however long a picture takes to draw.
  PUSH AF
  PUSH BC
  PUSH DE
  PUSH HL
  LD HL,frames
  INC (HL)
  CALL play_music
  CALL play_effect
  CALL send_note
  POP HL
  POP DE
  POP BC
  POP AF
  EI
  RETI

frames: DB 0
last_frame: DB 0
animation: DB 0
; Player position: a byte of 1/65536 cells, then the 8.8 position
player_x: DB 0,0,0
player_y: DB 0,0,0
heading: DEFW 0
sine_size: DB 0
sine_sign: DB 0
cosine_size: DB 0
cosine_sign: DB 0
walk_speed: DEFW 0
side_speed: DEFW 0
turn_speed: DB 0
walk_goal: DEFW 0
side_goal: DEFW 0
turn_goal: DB 0
new_key: DB 0
held_key: DB 0
player_cell: DB 0
memory: DB 0
pokes: DB 0
bugs: DB 0
level: DB 0
clock_frames: DB 0
seconds: DEFW 0
poke_count: DEFW 0
reload: DB 0
flash_time: DB 0
poke_wanted: DB 0
shake: DB 0
map_on: DB 0
music_on: DB 0
finished: DB 0
aimed_at: DEFW 0
message_time: DB 0
random_seed: DEFW 1

; ---------------------------------------------------------------- program flow
start:
  DI
  LD SP,0
  IM 1
  CALL build_tables
  XOR A
  LD (note_head),A
  LD (note_tail),A
  LD (map_on),A
  LD (effect_on),A
  LD A,1
  LD (music_on),A
  EI
title:
  LD A,50
  LD (music_volume),A
  CALL restart_music
  XOR A
  LD (level),A
  CALL load_level
  LD A,7
  LD (player_x+2),A
  LD A,4
  LD (player_y+2),A
  CALL clear_screen
  LD HL,title_page
  CALL print_page
  CALL flush_keys
title_loop:
  CALL wait_frame
  LD HL,(heading)
  ADD HL,DE
  LD (heading),HL
  LD HL,animation
  ADD A,(HL)
  LD (HL),A
  CALL draw_world
  LD HL,title_art
  LD DE,PIXELS+7*64+8+4
  LD BC,${titleRows[0].length}*256+${titleRows.length}
  CALL draw_overlay
  LD A,17
  CALL show_rows
  IN A,(5)
  CP ' '
  JR NZ,title_loop
  LD HL,0
  LD (seconds),HL
  LD (poke_count),HL
  LD A,20
  LD (pokes),A
  LD A,(frames)
  LD (random_seed),A

start_level:
  LD A,FULL_MEMORY
  LD (memory),A
  LD A,24
  LD (music_volume),A
  LD HL,start_effect
  CALL play
  CALL dissolve_white
  LD A,(level)
  LD HL,level_pages
  CALL table_word
  CALL print_page
  CALL load_level
  CALL restart_music
  LD B,130
  CALL pause_frames
  CALL clear_screen
  LD HL,goal_text
  CALL message
  CALL flush_keys
  LD A,(frames)
  LD (last_frame),A

; The game advances once per display frame and is drawn as often as the CPU manages, so a slow
; CPU shows fewer pictures of a game that keeps pace with the display.
game_loop:
  CALL wait_frame
  LD B,A
advance:
  PUSH BC
  CALL game_tick
  POP BC
  LD A,(finished)
  OR A
  JR NZ,level_over
  DJNZ advance
  CALL draw_world
  CALL draw_gun
  CALL draw_map
  LD A,22
  CALL show_rows
  CALL draw_status
  JR game_loop

level_over:
  CP 2
  JP Z,crash
  LD HL,exit_effect
  CALL play
  LD HL,level
  INC (HL)
  LD A,(HL)
  CP ${levels.length}
  JP NZ,start_level
  CALL dissolve_white
  LD HL,victory_page
  CALL print_page
  LD HL,(seconds)
  LD DE,SCREEN+12*32+20
  CALL print_number
  LD HL,(poke_count)
  LD DE,SCREEN+14*32+20
  CALL print_number
  CALL wait_space
  JP title

; Losing the last memory fills the screen with random characters, then reports the
; ZX81's own error: 4, not enough memory, at a line number for this level.
crash:
  LD HL,crash_effect
  CALL play
  LD A,1
  CALL dissolve
  CALL dissolve_white
  LD HL,crash_page
  CALL print_page
  LD A,(level)
  ADD A,'1'
  LD (SCREEN+22*32+2),A
  CALL wait_space
  LD A,20
  LD (pokes),A
  JP start_level

; Wait for at least one display frame. Returns the number of frames that passed in A, and
; in DE. More than 6 slow the game down instead of making creatures jump.
wait_frame:
  LD A,(last_frame)
  LD B,A
  LD A,(frames)
  SUB B
  JR NZ,frame_passed
  HALT
  JR wait_frame
frame_passed:
  LD C,A
  ADD A,B
  LD (last_frame),A
  LD A,C
  CP 7
  JR C,frame_count
  LD A,6
frame_count:
  LD E,A
  LD D,0
  RET

pause_frames:
  HALT
  DJNZ pause_frames
  RET

flush_keys:
  IN A,(5)
  CP NO_KEY
  JR NZ,flush_keys
  LD (new_key),A
  LD (held_key),A
  RET

wait_space:
  CALL flush_keys
wait_space_loop:
  HALT
  IN A,(5)
  CP ' '
  JR NZ,wait_space_loop
  RET

; ---------------------------------------------------------------- one game step
game_tick:
  LD HL,animation
  INC (HL)
  LD HL,clock_frames
  INC (HL)
  LD A,(HL)
  CP 60
  JR C,clock_done
  LD (HL),0
  LD HL,(seconds)
  INC HL
  LD (seconds),HL
clock_done:
  LD HL,shake
  CALL count_down
  LD HL,reload
  CALL count_down
  LD HL,flash_time
  CALL count_down
  CALL read_keys
  LD A,(finished)
  OR A
  RET NZ
  CALL move_player
  CALL fire
  LD A,(animation)
  AND 7
  CALL Z,map_distances
  CALL move_doors
  CALL move_things
  ; Standing in the open exit ends the level.
  LD A,(player_cell)
  LD L,A
  LD H,MAP_PAGE
  LD A,(HL)
  AND 127
  CP ${EXIT}
  RET NZ
  LD A,1
  LD (finished),A
  RET

count_down:
  LD A,(HL)
  OR A
  RET Z
  DEC (HL)
  RET

; Port 1 reports only the newest key held. A key that replaces another without a gap means
; that the other is still held, so remembering it lets the player walk and turn at once.
read_keys:
  IN A,(1)
  CALL letter_key
  LD C,A
  LD HL,new_key
  LD A,(HL)
  CP C
  JR Z,keys_known
  LD (HL),C
  LD B,A
  LD HL,held_key
  LD A,C
  CP NO_KEY
  JR Z,release_held
  CP (HL)
  JR Z,release_held
  LD A,B
  CP ' '
  JR Z,keys_known
  LD (HL),A
  JR keys_known
release_held:
  LD (HL),NO_KEY
keys_known:
  LD HL,0
  LD (walk_goal),HL
  LD (side_goal),HL
  XOR A
  LD (turn_goal),A
  LD A,(held_key)
  CALL steer
  LD A,(new_key)
  CALL steer
  CP ' '
  JR NZ,read_presses
  LD A,1
  LD (poke_wanted),A
read_presses:
  IN A,(5)
  CP NO_KEY
  RET Z
  CP ' '
  JR NZ,not_poke
  LD A,1
  LD (poke_wanted),A
  JR read_presses
not_poke:
  CP 'M'
  JR NZ,not_map
  LD A,(map_on)
  XOR 1
  LD (map_on),A
  JR read_presses
not_map:
  CP 'N'
  JR NZ,not_music
  LD A,(music_on)
  XOR 1
  LD (music_on),A
  JR read_presses
not_music:
  CP 'P'
  JR NZ,read_presses
  LD A,(music_on)
  PUSH AF
  XOR A
  LD (music_on),A
  LD HL,pause_text
  CALL message
paused:
  HALT
  IN A,(5)
  CP 'P'
  JR NZ,paused
  POP AF
  LD (music_on),A
  LD HL,resume_text
  CALL message
  LD A,(frames)
  LD (last_frame),A
  RET

letter_key:
  CP 112
  JR NZ,not_up
  LD A,'W'
not_up:
  CP 113
  JR NZ,not_down
  LD A,'S'
not_down:
  CP 114
  JR NZ,not_left
  LD A,'A'
not_left:
  CP 115
  RET NZ
  LD A,'D'
  RET

steer:
  LD HL,3584
  CP 'W'
  JR Z,steer_walk
  LD HL,-2800
  CP 'S'
  JR Z,steer_walk
  CP 'Q'
  JR Z,steer_side
  LD HL,2800
  CP 'E'
  JR Z,steer_side
  LD B,-9
  CP 'A'
  JR Z,steer_turn
  LD B,9
  CP 'D'
  RET NZ
steer_turn:
  LD HL,turn_goal
  LD (HL),B
  RET
steer_walk:
  LD (walk_goal),HL
  RET
steer_side:
  LD (side_goal),HL
  RET

; Speeds glide toward their goals. Turning starts slowly, for aiming, and stops at once.
move_player:
  LD A,(turn_goal)
  LD B,A
  OR A
  JR Z,set_turn
  LD A,(turn_speed)
  JP M,turn_left
  BIT 7,A
  JR Z,turn_right
  XOR A
turn_right:
  INC A
  CP B
  JR C,set_turn
  LD A,B
  JR set_turn
turn_left:
  BIT 7,A
  JR NZ,turn_more
  XOR A
turn_more:
  DEC A
  CP B
  JR NC,set_turn
  LD A,B
set_turn:
  LD (turn_speed),A
  LD E,A
  RLA
  SBC A,A
  LD D,A
  LD HL,(heading)
  ADD HL,DE
  LD A,H
  AND 3
  LD H,A
  LD (heading),HL
  CALL find_heading
  LD HL,walk_goal
  LD DE,walk_speed
  CALL glide
  LD HL,side_goal
  LD DE,side_speed
  CALL glide

  ; East-west movement, undone when it ends inside a wall, then north-south movement.
  ; Testing them separately lets the player slide along walls.
  LD DE,(walk_speed)
  CALL times_cosine
  PUSH HL
  LD DE,(side_speed)
  CALL times_sine
  EX DE,HL
  POP HL
  OR A
  SBC HL,DE
  LD DE,player_x
  CALL try_move
  LD DE,(walk_speed)
  CALL times_sine
  PUSH HL
  LD DE,(side_speed)
  CALL times_cosine
  POP DE
  ADD HL,DE
  LD DE,player_y
  CALL try_move
find_cell:
  LD A,(player_y+2)
  ADD A,A
  ADD A,A
  ADD A,A
  ADD A,A
  LD HL,player_x+2
  ADD A,(HL)
  LD (player_cell),A
  RET

glide:
  PUSH DE
  LD C,(HL)
  INC HL
  LD B,(HL)
  EX DE,HL
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD H,B
  LD L,C
  OR A
  SBC HL,DE
  SRA H
  RR L
  SRA H
  RR L
  ADD HL,DE
  EX DE,HL
  POP HL
  LD (HL),E
  INC HL
  LD (HL),D
  RET

; Add the signed movement HL to the 3-byte position at DE unless a wall is in the way.
try_move:
  PUSH DE
  LD A,(DE)
  LD C,A
  ADD A,L
  LD (DE),A
  INC DE
  LD A,(DE)
  LD B,A
  ADC A,H
  LD (DE),A
  INC DE
  LD A,(DE)
  PUSH AF
  LD L,0
  BIT 7,H
  JR Z,move_sign
  DEC L
move_sign:
  POP AF
  PUSH AF
  ; The carry of the middle byte was saved with the cell number.
  ADC A,L
  LD (DE),A
  PUSH BC
  CALL player_blocked
  POP BC
  POP HL
  POP DE
  RET Z
  LD A,C
  LD (DE),A
  INC DE
  LD A,B
  LD (DE),A
  INC DE
  LD A,H
  LD (DE),A
  RET

; Returns nonzero when any corner of the square around the player is inside a wall.
PLAYER_RADIUS EQU 56
player_blocked:
  LD HL,(player_x+1)
  LD DE,PLAYER_RADIUS
  ADD HL,DE
  LD B,H
  LD DE,-2*PLAYER_RADIUS
  ADD HL,DE
  LD C,H
  LD HL,(player_y+1)
  LD DE,PLAYER_RADIUS
  ADD HL,DE
  LD A,H
  CALL blocked_pair
  RET NZ
  LD DE,-2*PLAYER_RADIUS
  ADD HL,DE
  LD A,H
blocked_pair:
  ADD A,A
  ADD A,A
  ADD A,A
  ADD A,A
  LD D,A
  ADD A,B
  CALL solid
  RET NZ
  LD A,D
  ADD A,C
; Returns nonzero when cell A is a wall or a door that is not open.
solid:
  PUSH HL
  LD L,A
  LD H,MAP_PAGE
  LD A,(HL)
  AND 127
  JR Z,solid_done
  CP ${DOOR}
  JR C,solid_wall
  LD H,DOOR_PAGE
  LD A,(HL)
  CP 14
  JR C,solid_wall
  XOR A
  JR solid_done
solid_wall:
  OR 1
solid_done:
  POP HL
  RET

fire:
  LD HL,poke_wanted
  LD A,(HL)
  OR A
  RET Z
  LD A,(reload)
  OR A
  RET NZ
  LD (HL),A
  LD HL,pokes
  LD A,(HL)
  OR A
  JR NZ,fire_poke
  LD A,30
  LD (reload),A
  LD HL,empty_effect
  CALL play
  LD HL,empty_text
  JP message
fire_poke:
  DEC (HL)
  LD HL,(poke_count)
  INC HL
  LD (poke_count),HL
  LD A,POKE_FRAMES
  LD (reload),A
  LD A,5
  LD (flash_time),A
  LD HL,poke_effect
  CALL play
  ; aimed_at is the nearest creature that the last picture drew under the crosshair.
  LD HL,(aimed_at)
  LD A,H
  OR A
  RET Z
  PUSH HL
  POP IX
  LD A,(IX+KIND)
  OR A
  RET Z
  CP SHOT
  RET NC
  LD (IX+AWAKE),1
  LD (IX+FLASH),6
  DEC (IX+HEALTH)
  JR Z,fixed
  LD HL,hit_effect
  CALL play
  LD A,(IX+KIND)
  CP GOTO
  RET NZ
; A GOTO that is hit jumps to a random free cell that it can walk back from.
jump:
  CALL random
  LD L,A
  LD H,DISTANCE_PAGE
  LD A,(HL)
  CP 3
  JR C,jump
  CP 9
  JR NC,jump
  LD A,L
  CALL solid
  JR NZ,jump
  LD (IX+TARGET),L
  CALL place_thing
  LD HL,jump_effect
  CALL play
  LD HL,jump_text
  JP message
fixed:
  LD (IX+AWAKE),0
  LD A,(IX+KIND)
  LD HL,fixed_texts-2
  CALL table_word
  CALL message
  LD (IX+KIND),BOOM
  LD (IX+TIMER),16
  LD HL,fixed_effect
  CALL play
  LD HL,bugs
  DEC (HL)
  RET NZ
  LD HL,clear_effect
  CALL play
  LD HL,clear_text
  JP message

; ---------------------------------------------------------------- doors
; Each door slides 1/16 of its width per two frames, open while someone is beside it.
move_doors:
  LD A,(animation)
  RRA
  RET C
  LD DE,DOORS
next_door:
  LD A,(DE)
  INC DE
  OR A
  RET Z
  LD C,A
  LD L,A
  LD H,MAP_PAGE
  LD A,(HL)
  AND 127
  CP ${EXIT}
  JR NZ,door_visitors
  LD A,(bugs)
  OR A
  JR NZ,next_door
door_visitors:
  LD A,(player_cell)
  CALL beside
  JR C,open_door
  LD IX,THINGS
door_thing:
  LD A,(IX+AWAKE)
  OR A
  JR Z,door_next_thing
  PUSH DE
  CALL thing_cell
  POP DE
  CALL beside
  JR C,open_door
door_next_thing:
  PUSH DE
  LD DE,16
  ADD IX,DE
  CALL things_left
  POP DE
  JR C,door_thing
  LD L,C
  LD H,DOOR_PAGE
  LD A,(HL)
  OR A
  JR Z,next_door
  DEC (HL)
  JR next_door
open_door:
  LD L,C
  LD H,DOOR_PAGE
  LD A,(HL)
  CP 16
  JR Z,next_door
  INC (HL)
  OR A
  JR NZ,next_door
  LD HL,door_effect
  CALL play
  JR next_door

; Carry when cell A is door C or one of the four cells around it
beside:
  SUB C
  JR Z,is_beside
  CP 1
  JR Z,is_beside
  CP 255
  JR Z,is_beside
  CP 16
  JR Z,is_beside
  CP 240
  JR Z,is_beside
  OR A
  RET
is_beside:
  SCF
  RET

; Carry while IX has not passed the last thing
things_left:
  PUSH IX
  POP HL
  PUSH DE
  LD DE,THINGS_END
  OR A
  SBC HL,DE
  POP DE
  RET

; ---------------------------------------------------------------- creatures
; Fill the distance page with each cell's walking distance from the player, breadth first,
; so that every creature finds its way by stepping to a smaller number.
map_distances:
  LD H,DISTANCE_PAGE
  LD L,0
  LD D,H
  LD E,1
  LD (HL),255
  LD BC,255
  LDIR
  LD A,(player_cell)
  LD L,A
  LD (HL),0
  LD (QUEUE_PAGE*256),A
  LD DE,QUEUE_PAGE*256
  LD C,1
; E is the head of the queue, C its tail, and B the distance of the cells being reached.
next_cell:
  LD A,E
  CP C
  RET Z
  LD A,(DE)
  INC E
  LD L,A
  LD H,DISTANCE_PAGE
  LD B,(HL)
  INC B
  SUB 16
  CALL reach
  ADD A,15
  CALL reach
  ADD A,2
  CALL reach
  ADD A,15
  CALL reach
  JR next_cell
reach:
  LD L,A
  LD H,DISTANCE_PAGE
  LD A,(HL)
  INC A
  JR NZ,reach_done
  LD H,MAP_PAGE
  LD A,(HL)
  AND 127
  JR Z,reach_free
  CP ${DOOR}
  JR NZ,reach_done
reach_free:
  LD H,DISTANCE_PAGE
  LD (HL),B
  LD H,QUEUE_PAGE
  LD A,L
  LD L,C
  LD (HL),A
  INC C
  RET
reach_done:
  LD A,L
  RET

move_things:
  LD IX,THINGS
move_next_thing:
  LD A,(IX+KIND)
  OR A
  CALL NZ,move_thing
  LD DE,16
  ADD IX,DE
  CALL things_left
  JR C,move_next_thing
  RET
move_thing:
  CP SHOT
  JP C,move_creature
  JP Z,move_shot
  CP BOOM
  JR NZ,lie_there
  DEC (IX+TIMER)
  RET NZ
  LD (IX+KIND),0
  RET
; Chips and tapes wait to be walked over. A chip stays while memory is full.
lie_there:
  LD C,150
  CALL near_player
  RET NC
  LD A,(IX+KIND)
  CP CHIP
  JR Z,take_chip
  LD A,(pokes)
  ADD A,15
  CP 100
  JR C,take_tape
  LD A,99
take_tape:
  LD (pokes),A
  LD HL,tape_text
  JR taken
take_chip:
  LD A,(memory)
  CP FULL_MEMORY
  RET Z
  ADD A,4
  CP FULL_MEMORY
  JR C,more_memory
  LD A,FULL_MEMORY
more_memory:
  LD (memory),A
  LD HL,chip_text
taken:
  LD (IX+KIND),0
  CALL message
  LD HL,take_effect
  JP play

move_shot:
  LD E,(IX+TARGET)
  LD HL,XPOS
  CALL shot_axis
  LD E,(IX+TIMER)
  LD HL,YPOS
  CALL shot_axis
  CALL thing_cell
  CALL solid
  JR NZ,shot_gone
  LD C,90
  CALL near_player
  RET NC
  LD A,2
  CALL lose_memory
shot_gone:
  LD (IX+KIND),BOOM
  LD (IX+TIMER),10
  RET
; Add the signed byte E to the coordinate at offset HL of the thing.
shot_axis:
  PUSH IX
  POP BC
  ADD HL,BC
  LD A,E
  RLA
  SBC A,A
  LD D,A
  LD A,(HL)
  ADD A,E
  LD (HL),A
  INC HL
  LD A,(HL)
  ADC A,D
  LD (HL),A
  RET

move_creature:
  LD A,(IX+FLASH)
  OR A
  JR Z,no_flash
  DEC (IX+FLASH)
no_flash:
  CALL thing_cell
  LD L,A
  LD H,DISTANCE_PAGE
  LD B,(HL)
  LD A,(IX+AWAKE)
  OR A
  JR NZ,hunt
  ; Creatures wake on sight or when the player comes close.
  LD A,(IX+SEEN)
  OR A
  JR NZ,wake
  LD A,B
  CP 4
  RET NC
wake:
  LD (IX+AWAKE),1
  LD (IX+TIMER),20
  LD HL,wake_effect
  JP play
hunt:
  LD A,(IX+TIMER)
  OR A
  JR Z,rested
  DEC (IX+TIMER)
rested:
  LD A,(IX+KIND)
  CP WOBBLE
  CALL Z,spit
  LD A,B
  CP 2
  JR NC,walk
  LD C,190
  CALL near_player
  JR NC,walk
  LD A,(IX+TIMER)
  OR A
  RET NZ
  LD (IX+TIMER),50
  LD A,(IX+KIND)
  LD HL,bites
  CALL table_byte
  JP lose_memory

; Step toward the middle of the target cell, then choose the next cell.
walk:
  LD A,(IX+KIND)
  LD HL,speeds
  CALL table_byte
  LD C,A
  LD A,(IX+TARGET)
  AND 15
  LD D,A
  LD HL,XPOS
  CALL walk_axis
  PUSH AF
  LD A,(IX+TARGET)
  RRCA
  RRCA
  RRCA
  RRCA
  AND 15
  LD D,A
  LD HL,YPOS
  CALL walk_axis
  POP HL
  OR H
  RET NZ
  LD A,(IX+TARGET)
  LD L,A
  LD H,DISTANCE_PAGE
  LD B,(HL)
  SUB 16
  CALL consider
  RET C
  LD A,(IX+TARGET)
  DEC A
  CALL consider
  RET C
  LD A,(IX+TARGET)
  INC A
  CALL consider
  RET C
  LD A,(IX+TARGET)
  ADD A,16
; Take cell A as the target, with carry, when it is nearer than B, open and unclaimed.
consider:
  LD L,A
  LD H,DISTANCE_PAGE
  LD A,(HL)
  CP B
  RET NC
  LD A,L
  CALL solid
  JR NZ,refuse
  LD E,L
  LD HL,THINGS+TARGET
  LD C,20
claimed:
  LD A,(HL)
  CP E
  JR NZ,claim_next
  ; Only living creatures claim cells.
  LD D,L
  LD A,L
  SUB TARGET
  LD L,A
  LD A,(HL)
  LD L,D
  DEC A
  CP WOBBLE
  JR C,refuse
claim_next:
  LD A,L
  ADD A,16
  LD L,A
  JR NC,claim_same_page
  INC H
claim_same_page:
  DEC C
  JR NZ,claimed
  LD (IX+TARGET),E
  SCF
  RET
refuse:
  OR A
  RET

; Move the coordinate at offset HL by at most C toward the middle of cell D.
; Returns 0 in A when it is already there.
walk_axis:
  PUSH BC
  PUSH IX
  POP BC
  ADD HL,BC
  POP BC
  PUSH HL
  LD E,(HL)
  INC HL
  LD H,(HL)
  LD L,E
  LD E,128
  EX DE,HL
  OR A
  SBC HL,DE
  JR NZ,walk_on
  POP HL
  XOR A
  RET
walk_on:
  JP M,walk_back
  CALL limit_step
  ADD HL,DE
  JR walk_store
walk_back:
  CALL negate
  CALL limit_step
  EX DE,HL
  OR A
  SBC HL,DE
walk_store:
  EX DE,HL
  POP HL
  LD (HL),E
  INC HL
  LD (HL),D
  LD A,1
  RET
limit_step:
  LD A,H
  OR A
  JR NZ,full_step
  LD A,L
  CP C
  RET C
full_step:
  LD H,0
  LD L,C
  RET

; Every 100 frames, a WOBBLE that sees the player rattles the machine and spits a shot.
spit:
  LD A,(IX+SPIT_WAIT)
  OR A
  JR Z,spit_ready
  DEC (IX+SPIT_WAIT)
  RET
spit_ready:
  LD A,(IX+SEEN)
  OR A
  RET Z
  LD (IX+SPIT_WAIT),100
  LD A,6
  LD (shake),A
  PUSH BC
  CALL aim_spit
  POP BC
  RET
aim_spit:
  LD IY,THINGS
  LD B,20
  LD DE,16
find_free:
  LD A,(IY+KIND)
  OR A
  JR Z,free_found
  ADD IY,DE
  DJNZ find_free
  RET
free_found:
  CALL thing_offset
  ; HL and DE are the way from the player to the creature: halve them to a speed, then
  ; reverse them.
halve_aim:
  CALL is_slow
  JR NC,halve_both
  EX DE,HL
  CALL is_slow
  EX DE,HL
  JR C,aim_done
halve_both:
  SRA H
  RR L
  SRA D
  RR E
  JR halve_aim
aim_done:
  XOR A
  SUB L
  LD (IY+TARGET),A
  XOR A
  SUB E
  LD (IY+TIMER),A
  LD (IY+KIND),SHOT
  LD (IY+AWAKE),0
  LD (IY+FLASH),0
  LD A,(IX+XPOS)
  LD (IY+XPOS),A
  LD A,(IX+XPOS+1)
  LD (IY+XPOS+1),A
  LD A,(IX+YPOS)
  LD (IY+YPOS),A
  LD A,(IX+YPOS+1)
  LD (IY+YPOS+1),A
  LD HL,spit_effect
  JP play
; Carry when HL is from -16 to 15
is_slow:
  LD A,L
  ADD A,16
  LD C,A
  LD A,H
  ADC A,0
  RET NZ
  LD A,C
  CP 32
  RET

; HL = thing x - player x, DE = thing y - player y
thing_offset:
  LD L,(IX+YPOS)
  LD H,(IX+YPOS+1)
  LD DE,(player_y+1)
  OR A
  SBC HL,DE
  PUSH HL
  LD L,(IX+XPOS)
  LD H,(IX+XPOS+1)
  LD DE,(player_x+1)
  OR A
  SBC HL,DE
  POP DE
  RET

; Carry when the thing is within C/256 cells of the player on both axes
near_player:
  CALL thing_offset
  CALL within
  RET NC
  EX DE,HL
within:
  BIT 7,H
  CALL NZ,negate
  LD A,H
  OR A
  RET NZ
  LD A,L
  CP C
  RET

thing_cell:
  LD A,(IX+YPOS+1)
  ADD A,A
  ADD A,A
  ADD A,A
  ADD A,A
  ADD A,(IX+XPOS+1)
  RET
; Put the thing in the middle of cell L.
place_thing:
  LD A,L
  AND 15
  LD (IX+XPOS+1),A
  LD A,L
  RRCA
  RRCA
  RRCA
  RRCA
  AND 15
  LD (IX+YPOS+1),A
  LD (IX+XPOS),128
  LD (IX+YPOS),128
  RET

lose_memory:
  LD C,A
  LD A,14
  LD (shake),A
  LD HL,hurt_effect
  CALL play
  LD A,(memory)
  SUB C
  JR Z,out_of_memory
  JR NC,memory_left
out_of_memory:
  LD A,2
  LD (finished),A
  XOR A
memory_left:
  LD (memory),A
  RET

; ---------------------------------------------------------------- levels
load_level:
  LD HL,THINGS
  LD DE,THINGS+1
  LD BC,THINGS_END-THINGS-1
  LD (HL),0
  LDIR
  LD HL,DOOR_PAGE*256
  LD DE,DOOR_PAGE*256+1
  LD BC,255
  LD (HL),0
  LDIR
  XOR A
  LD (finished),A
  LD (bugs),A
  LD (reload),A
  LD (flash_time),A
  LD (poke_wanted),A
  LD (shake),A
  LD (turn_speed),A
  LD HL,0
  LD (heading),HL
  LD (walk_speed),HL
  LD (side_speed),HL
  LD (aimed_at),HL
  LD A,(level)
  LD H,A
  LD L,0
  LD DE,level_maps
  ADD HL,DE
  LD DE,MAP_PAGE*256
  LD BC,DOORS
  LD IX,THINGS
load_cell:
  LD A,(HL)
  CP ${THING_CODE}
  JR C,load_tile
  CP ${START_CODE}
  JR Z,load_player
  SUB ${THING_CODE}
  PUSH HL
  LD (IX+KIND),A
  LD L,E
  LD (IX+TARGET),E
  CALL place_thing
  LD A,(IX+KIND)
  CP SHOT
  JR NC,load_thing_done
  LD HL,healths
  CALL table_byte
  LD (IX+HEALTH),A
  LD HL,bugs
  INC (HL)
load_thing_done:
  PUSH DE
  LD DE,16
  ADD IX,DE
  POP DE
  POP HL
  XOR A
  JR load_store
load_player:
  LD A,E
  LD (player_cell),A
  AND 15
  LD (player_x+2),A
  LD A,E
  RRCA
  RRCA
  RRCA
  RRCA
  AND 15
  LD (player_y+2),A
  LD A,128
  LD (player_x+1),A
  LD (player_y+1),A
  LD (DE),A
  JR load_next
load_tile:
  CP ${DOOR}
  JR C,load_store
  PUSH AF
  LD A,E
  LD (BC),A
  INC BC
  POP AF
load_store:
  LD (DE),A
load_next:
  INC HL
  INC E
  JR NZ,load_cell
  XOR A
  LD (BC),A
  JP map_distances

; ---------------------------------------------------------------- arithmetic
; HL = DE * A / 256. multiply_all returns the whole 24-bit product in A, H and L.
multiply:
  CALL multiply_all
  LD L,H
  LD H,A
  RET
multiply_all:
  LD HL,0
${multiplyStep}
  RET

negate:
  XOR A
  SUB L
  LD L,A
  SBC A,A
  SUB H
  LD H,A
  RET

; HL = signed DE times the sine or cosine of the heading
times_sine:
  LD BC,(sine_size)
  JR times_signed
times_cosine:
  LD BC,(cosine_size)
; C is the size of the factor and bit 7 of B its sign.
times_signed:
  LD A,D
  XOR B
  PUSH AF
  BIT 7,D
  JR Z,times_positive
  EX DE,HL
  CALL negate
  EX DE,HL
times_positive:
  LD A,C
  CALL multiply
  POP AF
  RLA
  RET NC
  JP negate

find_heading:
  LD HL,(heading)
  LD A,H
  AND 3
  LD H,A
  LD (heading),HL
  LD DE,SINE
  ADD HL,DE
  LD C,(HL)
  INC H
  LD E,(HL)
  LD HL,sine_size
  LD (HL),C
  INC HL
  RRA
  RRA
  RRA
  AND 128
  LD (HL),A
  INC HL
  LD (HL),E
  INC HL
  LD A,(heading+1)
  INC A
  RRA
  RRA
  RRA
  AND 128
  LD (HL),A
  RET

random:
  LD HL,(random_seed)
  LD A,H
  OR L
  JR NZ,random_step
  INC L
random_step:
  SRL H
  RR L
  JR NC,random_done
  LD A,H
  XOR 0B4H
  LD H,A
random_done:
  LD (random_seed),HL
  LD A,L
  RET

table_byte:
  ADD A,L
  LD L,A
  JR NC,table_same_page
  INC H
table_same_page:
  LD A,(HL)
  RET
table_word:
  ADD A,A
  CALL table_byte
  INC HL
  LD H,(HL)
  LD L,A
  RET

; HL = HL / DE
divide:
  LD A,H
  LD C,L
  LD HL,0
  LD B,16
divide_bit:
  RL C
  RLA
  ADC HL,HL
  SBC HL,DE
  JR NC,divide_fits
  ADD HL,DE
divide_fits:
  CCF
  DJNZ divide_bit
  RL C
  RLA
  LD H,A
  LD L,C
  RET

; ---------------------------------------------------------------- tables
build_tables:
  ; Unfold a quarter circle of sines and grid spacings into one and a quarter circles, so
  ; that the cosine of an angle is the sine 256 places later.
  LD BC,0
unfold:
  LD L,C
  LD H,0
  BIT 0,B
  JR Z,unfold_up
  LD HL,256
  LD D,0
  LD E,C
  OR A
  SBC HL,DE
unfold_up:
  PUSH HL
  LD DE,quarter_sine
  ADD HL,DE
  LD A,(HL)
  LD HL,SINE
  ADD HL,BC
  LD (HL),A
  POP HL
  ADD HL,HL
  LD DE,quarter_spacing
  ADD HL,DE
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD HL,SPACING
  ADD HL,BC
  ADD HL,BC
  LD (HL),E
  INC HL
  LD (HL),D
  INC BC
  LD A,B
  CP 5
  JR NZ,unfold

  ; For each distance in 1/64 cells: the height of a wall in 1/16 pixels, half its visible
  ; pixels, the texture rows per pixel, and the first texture row, in 1/256 rows.
  LD DE,1
  LD HL,0
  LD (step_now),HL
  XOR A
  LD (step_third),A
build_height:
  PUSH DE
  LD HL,${WALL_PIXELS * 16 * 64}
  CALL divide
  PUSH HL
  EX DE,HL
  ADD HL,HL
  LD BC,HEIGHT
  ADD HL,BC
  LD (HL),E
  INC HL
  LD (HL),D
  POP HL
  LD B,5
build_half:
  SRL H
  RR L
  DJNZ build_half
  LD A,H
  OR A
  LD A,L
  JR NZ,build_clip
  CP 23
  JR C,build_visible
build_clip:
  LD A,22
build_visible:
  POP HL
  PUSH HL
  LD DE,HALF
  ADD HL,DE
  LD (HL),A
  LD C,A
  ; The step grows by 4/3 per 1/64 cell.
  LD HL,(step_now)
  INC HL
  LD A,(step_third)
  INC A
  CP 3
  JR NZ,build_third
  INC HL
  XOR A
build_third:
  LD (step_third),A
  LD (step_now),HL
  EX DE,HL
  POP HL
  PUSH HL
  ADD HL,HL
  PUSH HL
  LD A,H
  ADD A,STEP/256
  LD H,A
  LD (HL),E
  INC HL
  LD (HL),D
  LD A,C
  CALL multiply_all
  SRL D
  RR E
  EX DE,HL
  OR A
  SBC HL,DE
  LD DE,2048
  ADD HL,DE
  EX DE,HL
  POP HL
  LD A,H
  ADD A,FIRST/256
  LD H,A
  LD (HL),E
  INC HL
  LD (HL),D
  POP DE
  INC DE
  LD A,D
  CP 4
  JR NZ,build_height

  ; Each wall has two pages, so that corners stand out: black with white lines, and, for
  ; walls that face east or west, grey with black lines. Doors look the same on both.
  LD HL,wall_art
  LD D,WALL_PAGE
build_wall:
  LD E,0
build_texel:
  LD A,D
  CP DOOR_ART
  LD A,(HL)
  LD (DE),A
  INC D
  JR NC,build_shade
  ; The edges along the floor and the ceiling stay black.
  LD A,E
  INC A
  AND 15
  CP 2
  LD A,${BLACK}
  JR C,build_shade
  LD A,(HL)
  OR A
  LD A,${BLACK}
  JR Z,build_shade
  LD A,${GREY}
build_shade:
  LD (DE),A
  DEC D
  INC HL
  INC E
  JR NZ,build_texel
  INC D
  INC D
  LD A,D
  CP WALL_PAGE+${2 * Object.keys(textures).length}
  JR NZ,build_wall
  RET
step_now: DEFW 0
step_third: DB 0

; ---------------------------------------------------------------- drawing
draw_world:
  LD HL,PIXELS
  LD DE,PIXELS+1
  LD BC,4095
  LD (HL),${WHITE}
  LDIR
  CALL find_heading
  CALL find_cell
  LD HL,0
  LD (aimed_at),HL
  CALL cast_walls
  JP draw_things

PLAIN_DISTANCE EQU 5
cast_walls:
  XOR A
  LD (column),A
  LD HL,PIXELS+MIDDLE
  LD (column_middle),HL
cast_column:
  LD A,(column)
  LD L,A
  LD H,0
  ADD HL,HL
  LD DE,column_angles
  ADD HL,DE
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD HL,(heading)
  ADD HL,DE
  LD A,H
  AND 3
  LD H,A
  LD (ray_angle),HL
  ; The distance along the ray between two grid lines that run east-west is the spacing at
  ; the sine, and between two that run north-south the spacing at the cosine.
  ADD HL,HL
  LD DE,SPACING
  ADD HL,DE
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD (next_y_op+1),DE
  LD BC,511
  ADD HL,BC
  LD C,(HL)
  INC HL
  LD B,(HL)
  LD (next_x_op+1),BC
  ; Distance to the first grid line on each axis
  BIT 1,A
  LD A,(player_y+1)
  LD H,-16
  JR NZ,ray_north
  LD H,16
  CPL
ray_north:
  PUSH AF
  LD A,H
  LD (step_y_op+1),A
  POP AF
  CALL multiply
  PUSH HL
  LD D,B
  LD E,C
  LD A,(ray_angle+1)
  INC A
  BIT 1,A
  LD A,(player_x+1)
  LD H,-1
  JR NZ,ray_west
  LD H,1
  CPL
ray_west:
  PUSH AF
  LD A,H
  LD (step_x_op+1),A
  POP AF
  CALL multiply
  POP DE
  EXX
  LD H,MAP_PAGE
  LD A,(player_cell)
  LD L,A
  EXX
; HL is the distance to the next north-south grid line and DE to the next east-west one.
; Cross the nearer until the ray enters a wall. Bit 7 marks each cell as seen, for the map.
ray_step:
  LD A,L
  SUB E
  LD A,H
  SBC A,D
  JR NC,ray_cross_y
  EXX
  LD A,L
step_x_op:
  ADD A,0
  LD L,A
  SET 7,(HL)
  LD A,(HL)
  EXX
  AND 127
  JR NZ,hit_x
next_x_op:
  LD BC,0
  ADD HL,BC
  JR ray_step
ray_cross_y:
  EXX
  LD A,L
step_y_op:
  ADD A,0
  LD L,A
  SET 7,(HL)
  LD A,(HL)
  EXX
  AND 127
  JR NZ,hit_y
  EX DE,HL
next_y_op:
  LD BC,0
  ADD HL,BC
  EX DE,HL
  JR ray_step

; A door stands in the middle of its cell. The ray reaches it only when that point comes
; before the next grid line of the other axis, and passes where the door has slid away.
hit_x:
  LD (wall_hit),A
  CP ${DOOR}
  JR C,wall_x
  PUSH HL
  LD BC,(next_x_op+1)
  SRL B
  RR C
  ADD HL,BC
  LD A,L
  SUB E
  LD A,H
  SBC A,D
  JR NC,miss_x
  CALL place_on_x
  CALL past_door
  JR C,miss_x
  POP BC
  JR shade_x
miss_x:
  POP HL
  JR next_x_op
wall_x:
  CALL place_on_x
shade_x:
  LD C,A
  LD A,(ray_angle+1)
  INC A
  AND 2
  LD B,1
  JR draw_wall
hit_y:
  LD (wall_hit),A
  CP ${DOOR}
  JR C,wall_y
  PUSH DE
  EX DE,HL
  LD BC,(next_y_op+1)
  SRL B
  RR C
  ADD HL,BC
  EX DE,HL
  LD A,E
  SUB L
  LD A,D
  SBC A,H
  JR NC,miss_y
  CALL place_on_y
  CALL past_door
  JR C,miss_y
  POP BC
  JR shade_y
miss_y:
  POP DE
  EX DE,HL
  JR next_y_op
wall_y:
  CALL place_on_y
shade_y:
  EX DE,HL
  LD C,A
  LD A,(ray_angle+1)
  CPL
  AND 2
  LD B,0
; HL is the distance, C the place on the wall in 1/256 cells, B 1 for a grey wall, and A
; nonzero when the wall is seen from the side on which its texture runs backward.
draw_wall:
  OR A
  JR Z,wall_forward
  LD A,C
  CPL
  LD C,A
wall_forward:
  LD A,C
  AND 240
  LD (texture_column),A
  LD A,(wall_hit)
  DEC A
  ADD A,A
  ADD A,B
  ADD A,WALL_PAGE
  LD (texture_page),A
  LD A,B
  ADD A,PLAIN_ART
  LD (plain_page),A
  ; Distance measured straight ahead, not along the ray, keeps flat walls flat.
  EX DE,HL
  LD A,(column)
  LD L,A
  LD H,0
  LD BC,column_cosines
  ADD HL,BC
  LD A,(HL)
  CALL multiply
  LD A,H
  CP PLAIN_DISTANCE
  JR C,wall_in_table
  LD A,(texture_page)
  CP DOOR_ART
  JR NC,wall_detailed
  LD A,(plain_page)
  LD (texture_page),A
wall_detailed:
  LD A,H
  CP 16
  JR C,wall_in_table
  LD HL,4095
wall_in_table:
  SRL H
  RR L
  SRL H
  RR L
  LD D,H
  LD E,L
  SRL D
  RR E
  SRL D
  RR E
  LD A,(column)
  LD C,A
  LD B,WALL_DEPTH/256
  LD A,E
  LD (BC),A
  CALL find_size
  LD A,(half_height)
  OR A
  JR Z,column_done
  LD C,A
  LD HL,(column_middle)
  LD A,L
  SUB C
  LD L,A
  LD A,(texture_page)
  LD B,A
  LD A,C
  ADD A,A
  PUSH HL
  PUSH BC
  EXX
  POP BC
  POP HL
  EXX
  LD B,A
  LD A,(texture_column)
  LD C,A
  LD HL,(first_row)
  LD DE,(row_step)
; One texel per pixel: H is the texture row, and the other registers point to the texture
; page and the pixel.
wall_pixel:
  LD A,H
  OR C
  EXX
  LD C,A
  LD A,(BC)
  LD (HL),A
  INC L
  EXX
  ADD HL,DE
  DJNZ wall_pixel
column_done:
  LD HL,(column_middle)
  LD DE,64
  ADD HL,DE
  LD (column_middle),HL
  LD A,(column)
  INC A
  LD (column),A
  CP 64
  JP NZ,cast_column
  RET

; Where the ray meets the wall, in 1/256 cells along it, returned in A. HL or DE is the
; distance, and the player's position plus distance times sine or cosine is the place.
place_on_x:
  PUSH DE
  PUSH HL
  EX DE,HL
  LD HL,(ray_angle)
  LD A,H
  LD BC,SINE
  ADD HL,BC
  LD BC,(player_y+1)
  JR place_on
place_on_y:
  PUSH DE
  PUSH HL
  LD HL,(ray_angle)
  LD A,H
  INC A
  LD BC,SINE+256
  ADD HL,BC
  LD BC,(player_x+1)
place_on:
  AND 2
  LD B,A
  LD A,(HL)
  CALL multiply
  LD A,B
  OR A
  LD A,C
  JR NZ,place_back
  ADD A,L
  JR place_done
place_back:
  SUB L
place_done:
  POP HL
  POP DE
  RET

; Shift the place on the wall by the door's opening. Carry when the ray misses the door.
past_door:
  LD C,A
  EXX
  LD A,L
  EXX
  PUSH HL
  LD H,DOOR_PAGE
  LD L,A
  LD A,(HL)
  POP HL
  CP 16
  JR Z,door_open
  ADD A,A
  ADD A,A
  ADD A,A
  ADD A,A
  LD B,A
  LD A,C
  SUB B
  RET
door_open:
  SCF
  RET

; Look up the size of a wall or creature at distance HL, in 1/64 cells.
find_size:
  LD D,H
  LD E,L
  LD BC,HALF
  ADD HL,BC
  LD A,(HL)
  LD (half_height),A
  EX DE,HL
  ADD HL,HL
  LD BC,STEP
  ADD HL,BC
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD (row_step),DE
  LD BC,FIRST-STEP-1
  ADD HL,BC
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD (first_row),DE
  RET

column: DB 0
column_middle: DEFW 0
ray_angle: DEFW 0
wall_hit: DB 0
texture_page: DB 0
plain_page: DB 0
texture_column: DB 0
half_height: DB 0
row_step: DEFW 0
first_row: DEFW 0

; ---------------------------------------------------------------- creatures and objects
; Find every thing in front of the player, then draw them from far to near.
draw_things:
  LD IX,THINGS
  LD HL,IN_VIEW
  LD (view_end),HL
view_thing:
  LD (IX+SEEN),0
  LD A,(IX+KIND)
  OR A
  CALL NZ,project
  LD DE,16
  ADD IX,DE
  CALL things_left
  JR C,view_thing
draw_next:
  LD HL,IN_VIEW
  LD BC,0
  LD DE,0
; Find the greatest depth: BC is the greatest so far, and DE its entry.
find_far:
  LD A,(view_end)
  CP L
  JR Z,far_found
  PUSH DE
  LD E,(HL)
  INC HL
  LD D,(HL)
  INC HL
  LD A,D
  OR A
  JR Z,far_skip
  PUSH HL
  LD HL,DEPTH
  ADD HL,DE
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD H,B
  LD L,C
  OR A
  SBC HL,DE
  POP HL
  JR NC,far_skip
  LD B,D
  LD C,E
  POP DE
  LD D,H
  LD E,L
  JR find_far
far_skip:
  POP DE
  JR find_far
far_found:
  LD A,D
  OR A
  RET Z
  EX DE,HL
  DEC HL
  LD D,(HL)
  LD (HL),0
  DEC HL
  LD E,(HL)
  PUSH DE
  POP IX
  CALL draw_thing
  JR draw_next

; Turn the thing's position into a depth straight ahead and a distance to the right.
project:
  CALL thing_offset
  LD (offset_x),HL
  LD (offset_y),DE
  CALL times_sine
  PUSH HL
  LD DE,(offset_x)
  CALL times_cosine
  POP DE
  ADD HL,DE
  LD (IX+DEPTH),L
  LD (IX+DEPTH+1),H
  LD A,H
  CP 16
  RET NC
  OR A
  JR NZ,project_side
  LD A,L
  CP 72
  RET C
project_side:
  PUSH HL
  LD DE,(offset_x)
  CALL times_sine
  PUSH HL
  LD DE,(offset_y)
  CALL times_cosine
  POP DE
  OR A
  SBC HL,DE
  LD (IX+SIDEWAYS),L
  LD (IX+SIDEWAYS+1),H
  ; Skip it when it is outside the view: farther sideways than ahead, plus half a cell.
  BIT 7,H
  CALL NZ,negate
  POP DE
  LD BC,-128
  ADD HL,BC
  BIT 7,H
  JR NZ,thing_in_view
  OR A
  SBC HL,DE
  RET NC
thing_in_view:
  LD HL,(view_end)
  PUSH IX
  POP DE
  LD (HL),E
  INC HL
  LD (HL),D
  INC HL
  LD (view_end),HL
  RET

draw_thing:
  LD L,(IX+DEPTH)
  LD H,(IX+DEPTH+1)
  SRL H
  RR L
  SRL H
  RR L
  PUSH HL
  CALL find_size
  POP HL
  PUSH HL
  SRL H
  RR L
  SRL H
  RR L
  LD A,L
  LD (depth_op+1),A
  POP HL
  ADD HL,HL
  LD DE,HEIGHT
  ADD HL,DE
  LD E,(HL)
  INC HL
  LD D,(HL)
  LD (thing_height),DE
  ; Pixels to the right of the middle: sideways * height, both sides of the multiplication
  ; being wider than 8 bits
  LD L,(IX+SIDEWAYS)
  LD H,(IX+SIDEWAYS+1)
  BIT 7,H
  CALL NZ,negate
  LD B,D
  LD A,E
  EX DE,HL
  CALL multiply
  PUSH HL
  LD A,B
  CALL multiply_all
  POP DE
  ADD HL,DE
  BIT 7,(IX+SIDEWAYS+1)
  CALL NZ,negate
  LD DE,32*16
  ADD HL,DE
  LD DE,(thing_height)
  SRL D
  RR E
  OR A
  SBC HL,DE
  LD B,4
left_pixel:
  SRA H
  RR L
  DJNZ left_pixel
  LD (thing_left),HL
  ; Creatures alternate between two pictures, and a hit reverses black and white.
  LD A,(IX+KIND)
  DEC A
  ADD A,A
  LD B,A
  LD A,(IX+KIND)
  CP BOOM
  LD A,(animation)
  JR NZ,thing_walks
  LD A,(IX+TIMER)
  CPL
thing_walks:
  RRA
  RRA
  RRA
  AND 1
  ADD A,B
  ADD A,thing_art/256
  LD (texture_page),A
  LD A,(IX+FLASH)
  OR A
  JR Z,thing_plain
  LD A,${BLACK}
thing_plain:
  LD (flash_op+1),A
  ; One texture column per pixel column
  LD HL,(row_step)
  SRL H
  RR L
  LD (thing_across),HL
  LD HL,(thing_height)
  LD B,4
thing_width:
  SRL H
  RR L
  DJNZ thing_width
  LD B,L
  LD A,B
  OR A
  RET Z
thing_column:
  PUSH BC
  LD HL,(thing_left)
  LD A,H
  OR A
  JR NZ,thing_next
  LD A,L
  CP 64
  JR NC,thing_next
  LD H,WALL_DEPTH/256
  LD A,(HL)
depth_op:
  CP 0
  JR C,thing_next
  LD (IX+SEEN),1
  LD A,L
  AND 254
  XOR 30
  JR Z,thing_centre
  CP 62
  JR NZ,thing_visible
thing_centre:
  LD A,(IX+KIND)
  CP SHOT
  JR NC,thing_visible
  LD (aimed_at),IX
thing_visible:
  ; The pixel address is PIXELS + 64*column + MIDDLE - half height.
  LD H,L
  LD L,0
  SRL H
  RR L
  SRL H
  RR L
  LD A,(half_height)
  LD B,A
  LD A,L
  ADD A,MIDDLE
  SUB B
  LD L,A
  LD A,H
  ADD A,PIXELS/256
  LD H,A
  LD A,(texture_page)
  LD B,A
  PUSH HL
  PUSH BC
  EXX
  POP BC
  POP HL
  EXX
  LD A,(thing_across+1)
  ADD A,A
  ADD A,A
  ADD A,A
  ADD A,A
  LD C,A
  LD A,(half_height)
  ADD A,A
  JR Z,thing_next
  LD B,A
  LD HL,(first_row)
  LD DE,(row_step)
thing_pixel:
  LD A,H
  OR C
  EXX
  LD C,A
  LD A,(BC)
  CP ${CLEAR}
  JR Z,thing_clear
flash_op:
  XOR 0
  LD (HL),A
thing_clear:
  INC L
  EXX
  ADD HL,DE
  DJNZ thing_pixel
thing_next:
  LD HL,(thing_left)
  INC HL
  LD (thing_left),HL
  LD HL,(thing_across)
  LD DE,(row_step)
  ADD HL,DE
  LD (thing_across),HL
  POP BC
  DEC B
  JP NZ,thing_column
  RET

view_end: DEFW 0
offset_x: DEFW 0
offset_y: DEFW 0
thing_height: DEFW 0
thing_left: DEFW 0
thing_across: DEFW 0

; ---------------------------------------------------------------- overlays
; Draw a column-major picture at HL onto the pixels at DE. B is its width and C its height.
draw_overlay:
  PUSH BC
  PUSH DE
  LD B,C
overlay_pixel:
  LD A,(HL)
  INC HL
  CP ${CLEAR}
  JR Z,overlay_clear
  LD (DE),A
overlay_clear:
  INC E
  DJNZ overlay_pixel
  POP DE
  LD A,E
  ADD A,64
  LD E,A
  JR NC,overlay_same_page
  INC D
overlay_same_page:
  POP BC
  DJNZ draw_overlay
  RET

; The POKER bobs while the player walks and kicks when it fires.
draw_gun:
  LD C,0
  LD HL,(walk_speed)
  BIT 7,H
  CALL NZ,negate
  LD A,H
  CP 4
  JR C,gun_still
  LD A,(animation)
  RRA
  RRA
  RRA
  AND 3
  CP 3
  JR NZ,gun_bob
  LD A,1
gun_bob:
  LD C,A
gun_still:
  LD A,(flash_time)
  OR A
  JR Z,gun_ready
  LD HL,flash_art
  LD DE,PIXELS+24*64+8+26
  PUSH BC
  LD BC,16*256+${flashRows.length}
  CALL draw_overlay
  POP BC
  INC C
  INC C
gun_ready:
  LD HL,PIXELS+24*64+8+44-${gunRows.length - 2}
  LD B,0
  ADD HL,BC
  EX DE,HL
  LD HL,gun_art
  LD BC,16*256+${gunRows.length}
  CALL draw_overlay
  ; Crosshair: reverse two pairs of pixels.
  LD HL,PIXELS+28*64+MIDDLE
  CALL cross_mark
  LD HL,PIXELS+34*64+MIDDLE
cross_mark:
  LD A,(HL)
  XOR ${BLACK}
  LD (HL),A
  LD DE,64
  ADD HL,DE
  LD A,(HL)
  XOR ${BLACK}
  LD (HL),A
  RET

; One pixel per map cell. Cells that no ray has crossed stay grey.
draw_map:
  LD A,(map_on)
  OR A
  RET Z
  LD DE,PIXELS+46*64+8+2
  LD HL,MAP_PAGE*256
map_column:
  LD B,16
map_cell:
  LD A,(HL)
  LD C,${GREY}
  BIT 7,A
  JR Z,map_put
  LD C,${WHITE}
  AND 127
  JR Z,map_put
  LD C,${BLACK}
map_put:
  LD A,C
  LD (DE),A
  INC E
  LD A,L
  ADD A,16
  LD L,A
  DJNZ map_cell
  LD A,E
  ADD A,48
  LD E,A
  JR NC,map_same_page
  INC D
map_same_page:
  INC L
  LD A,L
  CP 16
  JR NZ,map_column
  LD A,(animation)
  AND 8
  RET Z
  LD A,(player_cell)
  CALL map_dot
  LD IX,THINGS
map_thing:
  LD A,(IX+AWAKE)
  OR A
  JR Z,map_next_thing
  CALL thing_cell
  CALL map_dot
map_next_thing:
  LD DE,16
  ADD IX,DE
  CALL things_left
  JR C,map_thing
  RET
map_dot:
  LD C,A
  AND 15
  LD H,A
  LD L,0
  SRL H
  RR L
  SRL H
  RR L
  LD A,C
  RRCA
  RRCA
  RRCA
  RRCA
  AND 15
  LD E,A
  LD D,0
  ADD HL,DE
  LD DE,PIXELS+46*64+8+2
  ADD HL,DE
  LD (HL),${BLACK}
  RET

; Turn the top A character rows of pixels into characters.
show_rows:
  LD B,A
  LD (show_count_op+1),A
  LD A,(shake)
  AND 3
  LD C,A
  LD A,(shake)
  OR A
  LD A,0
  JR Z,show_offset
  LD A,C
  LD HL,shakes
  CALL table_byte
show_offset:
  ADD A,B
  ADD A,B
  ADD A,7
  LD L,A
  LD H,PIXELS/256
  ; Work upward from the bottom row, which ends with the top-left pixel in the lowest bits.
  PUSH HL
  LD L,B
  DEC L
  LD H,0
  ADD HL,HL
  ADD HL,HL
  ADD HL,HL
  ADD HL,HL
  ADD HL,HL
  LD DE,SCREEN
  ADD HL,DE
  LD (show_to),HL
  POP HL
  LD A,32
show_column:
  PUSH AF
  PUSH HL
  LD D,H
  LD A,L
  ADD A,64
  LD E,A
  EXX
  LD HL,(show_to)
  LD DE,-32
  LD B,character_table/256
  EXX
show_count_op:
  LD B,0
show_cell:
  LD A,(DE)
  ADD A,A
  ADD A,A
  OR (HL)
  DEC L
  DEC E
  ADD A,A
  ADD A,A
  LD C,A
  LD A,(DE)
  OR C
  ADD A,A
  ADD A,A
  OR (HL)
  DEC L
  DEC E
  EXX
  LD C,A
  LD A,(BC)
  LD (HL),A
  ADD HL,DE
  EXX
  DJNZ show_cell
  LD HL,(show_to)
  INC HL
  LD (show_to),HL
  POP HL
  LD DE,128
  ADD HL,DE
  POP AF
  DEC A
  JR NZ,show_column
  RET
show_to: DEFW 0
shakes: DB 4,-3,2,-4

; ---------------------------------------------------------------- text
draw_status:
  LD HL,status_text
  LD DE,STATUS_ROW
  CALL print
  LD A,(memory)
  LD DE,STATUS_ROW+STATUS_MEMORY
  CALL print_two
  LD A,(pokes)
  LD DE,STATUS_ROW+STATUS_POKES
  CALL print_two
  LD A,(bugs)
  LD DE,STATUS_ROW+STATUS_BUGS
  CALL print_two
  LD A,(memory)
  CP 5
  JR NC,status_steady
  LD A,(animation)
  AND 16
  JR Z,status_steady
  LD HL,STATUS_ROW
  LD B,12
status_blink:
  RES 7,(HL)
  INC HL
  DJNZ status_blink
status_steady:
  LD HL,message_time
  LD A,(HL)
  OR A
  RET Z
  DEC (HL)
  RET NZ
clear_message:
  LD HL,MESSAGE_ROW
  LD DE,MESSAGE_ROW+1
  LD BC,31
  LD (HL),0
  LDIR
  RET

message:
  PUSH HL
  CALL clear_message
  POP HL
  LD DE,MESSAGE_ROW
  LD A,120
  LD (message_time),A
; Copy characters from HL to DE until the byte 255.
print:
  LD A,(HL)
  INC HL
  CP ${END}
  RET Z
  LD (DE),A
  INC DE
  JR print
print_page:
  LD E,(HL)
  INC HL
  LD D,(HL)
  INC HL
  LD A,D
  OR A
  RET Z
  CALL print
  JR print_page
print_two:
  LD B,'0'+128
tens:
  CP 10
  JR C,tens_done
  SUB 10
  INC B
  JR tens
tens_done:
  LD C,A
  LD A,B
  LD (DE),A
  INC DE
  LD A,C
  ADD A,'0'+128
  LD (DE),A
  RET
; Print HL, up to 9999, at DE.
print_number:
  LD BC,-1000
  CALL print_digit
  LD BC,-100
  CALL print_digit
  LD BC,-10
  CALL print_digit
  LD A,L
  ADD A,'0'
  LD (DE),A
  RET
print_digit:
  LD A,'0'-1
digit_up:
  INC A
  ADD HL,BC
  JR C,digit_up
  SBC HL,BC
  LD (DE),A
  INC DE
  RET

clear_screen:
  LD HL,SCREEN
  LD DE,SCREEN+1
  LD BC,767
  LD (HL),0
  LDIR
  RET

; Replace the screen's characters in a scattered order, with spaces when A is 0 and with
; random characters otherwise. A 10-bit shift register visits each number once.
dissolve_white:
  XOR A
dissolve:
  LD (dissolve_op+1),A
  LD HL,1
  LD C,0
dissolve_next:
  LD A,H
  CP 3
  JR NC,dissolve_skip
  PUSH HL
  LD DE,SCREEN
  ADD HL,DE
dissolve_op:
  LD A,0
  OR A
  JR Z,dissolve_put
  PUSH HL
  CALL random
  POP HL
  AND 191
dissolve_put:
  LD (HL),A
  POP HL
dissolve_skip:
  INC C
  LD A,C
  AND 15
  JR NZ,dissolve_step
  HALT
dissolve_step:
  SRL H
  RR L
  JR NC,dissolve_same
  LD A,H
  XOR 2
  LD H,A
  LD A,L
  XOR 64
  LD L,A
dissolve_same:
  LD A,H
  OR A
  JR NZ,dissolve_next
  LD A,L
  DEC A
  JR NZ,dissolve_next
  ; The register never holds 0, so the first character is replaced here.
  LD (SCREEN),A
  RET

; ---------------------------------------------------------------- sound
; The simulator reads the sound ports after each batch of instructions, so a second note
; written too soon replaces the first. Notes wait in a queue until port 3 reads 0, which
; shows that the simulator took the last one. Notes sent in different frames overlap.
send_note:
  IN A,(3)
  OR A
  RET NZ
  LD A,(note_head)
  LD HL,note_tail
  CP (HL)
  RET Z
  LD C,A
  INC A
  AND 7
  LD (note_head),A
  LD A,C
  CALL note_place
  LD A,(HL)
  INC HL
  OUT (2),A
  LD A,(HL)
  INC HL
  OUT (4),A
  LD A,(HL)
  OUT (3),A
  RET
note_place:
  ADD A,A
  ADD A,A
  LD HL,note_queue
  ADD A,L
  LD L,A
  RET NC
  INC H
  RET
; Queue a note: pitch B, volume C, duration D. A full queue drops it.
queue_note:
  LD A,(note_tail)
  LD E,A
  INC A
  AND 7
  LD HL,note_head
  CP (HL)
  RET Z
  LD (note_tail),A
  LD A,E
  CALL note_place
  LD (HL),B
  INC HL
  LD (HL),C
  INC HL
  LD (HL),D
  RET

; Start the sound effect at HL.
play:
  LD (effect_at),HL
  LD A,1
  LD (effect_wait),A
  LD (effect_on),A
  RET
play_effect:
  LD A,(effect_on)
  OR A
  RET Z
  LD HL,effect_wait
  DEC (HL)
  RET NZ
  LD HL,(effect_at)
  LD A,(HL)
  OR A
  JR NZ,effect_note
  LD (effect_on),A
  RET
effect_note:
  LD B,A
  INC HL
  LD C,(HL)
  INC HL
  LD D,(HL)
  INC HL
  LD A,(HL)
  LD (effect_wait),A
  INC HL
  LD (effect_at),HL
  JP queue_note

restart_music:
  LD HL,score
  LD (music_at),HL
  LD A,SLOW
  LD (tempo),A
  LD (music_wait),A
  RET
SLOW EQU 14
FAST EQU 8
; The theme creeps in slowly and hurries more with every repeat, as the orchestra does.
play_music:
  LD A,(music_on)
  OR A
  RET Z
  LD HL,music_wait
  DEC (HL)
  RET NZ
  LD A,(tempo)
  LD (HL),A
  LD HL,(music_at)
  LD A,(HL)
  INC A
  JR NZ,music_notes
  LD HL,tempo
  LD A,(HL)
  DEC A
  DEC A
  CP FAST
  JR NC,music_faster
  LD A,SLOW
music_faster:
  LD (HL),A
  LD HL,score
music_notes:
  LD B,(HL)
  INC HL
  PUSH HL
  LD A,(music_volume)
  LD C,A
  LD D,${duration(130)}
  LD A,B
  OR A
  CALL NZ,queue_note
  POP HL
  LD B,(HL)
  INC HL
  LD (music_at),HL
  LD A,B
  OR A
  RET Z
  ; Low sine tones sound quieter than high ones.
  LD A,(music_volume)
  LD C,A
  RRA
  AND 127
  ADD A,C
  LD C,A
  LD D,${duration(150)}
  JP queue_note

note_queue: DEFS 32
note_head: DB 0
note_tail: DB 0
effect_on: DB 0
effect_wait: DB 0
effect_at: DEFW 0
music_at: DEFW 0
music_wait: DB 0
music_volume: DB 0
tempo: DB 0

; Edvard Grieg, In the Hall of the Mountain King (1875). Each pair is an eighth note:
; the melody's pitch / 10 Hz and the bass's, where 0 adds no note.
score:
${score}
  DB 255
poke_effect:
${effect([[1500, 70, 25, 2], [900, 60, 30, 2], [500, 50, 40, 2]])}
empty_effect:
${effect([[200, 50, 15, 4], [200, 50, 15, 1]])}
hit_effect:
${effect([[300, 90, 40, 2], [180, 90, 60, 1]])}
jump_effect:
${effect([[400, 70, 30, 2], [800, 70, 30, 2], [1600, 70, 30, 2], [2400, 50, 40, 1]])}
fixed_effect:
${effect([[700, 85, 50, 3], [500, 85, 50, 3], [350, 85, 60, 3], [200, 95, 120, 1]])}
clear_effect:
${effect([[520, 80, 90, 6], [660, 80, 90, 6], [780, 80, 90, 6], [1040, 90, 300, 1]])}
wake_effect:
${effect([[160, 90, 50, 4], [220, 90, 60, 1]])}
spit_effect:
${effect([[1100, 60, 40, 2], [1300, 60, 40, 2], [1000, 60, 60, 1]])}
hurt_effect:
${effect([[110, 130, 90, 3], [90, 130, 90, 3], [70, 130, 140, 1]])}
take_effect:
${effect([[780, 70, 50, 4], [1040, 70, 50, 4], [1560, 70, 90, 1]])}
door_effect:
${effect([[120, 70, 60, 4], [150, 70, 60, 4], [190, 70, 60, 4], [240, 70, 60, 1]])}
start_effect:
${effect([[330, 70, 80, 6], [490, 70, 80, 6], [660, 80, 160, 1]])}
exit_effect:
${effect([[660, 70, 80, 6], [780, 70, 80, 6], [990, 70, 80, 6], [1320, 80, 300, 1]])}
crash_effect:
${effect([[500, 90, 120, 8], [420, 90, 120, 8], [350, 90, 120, 8], [280, 100, 160, 10], [200, 110, 200, 12], [120, 130, 600, 1]])}

; ---------------------------------------------------------------- data
healths:
${kindTable('health')}
speeds:
${kindTable('speed')}
bites:
${kindTable('bite')}
status_text:
${string(statusLine, INVERSE)}
STATUS_MEMORY EQU ${statusLine.indexOf('00K')}
STATUS_POKES EQU ${statusLine.indexOf('POKES') + 6}
STATUS_BUGS EQU ${statusLine.indexOf('BUGS') + 5}
goal_text:
${string('FIX EVERY BUG TO OPEN THE EXIT')}
clear_text:
${string('NO BUGS LEFT. FIND THE RUN EXIT')}
empty_text:
${string('OUT OF POKES')}
jump_text:
${string('IT JUMPED SOMEWHERE ELSE')}
chip_text:
${string('MEMORY CHIP: 4K MORE')}
tape_text:
${string('TAPE LOADED: 15 POKES')}
pause_text:
${string('PAUSED. P: CONTINUE')}
resume_text:
${string('CONT')}
fixed_texts: DEFW ${bugKinds.map(({ name }) => `fixed_${name}`).join(',')}
${bugKinds.map(({ name, fixed }) => `fixed_${name}:\n${string(fixed)}`).join('\n')}

title_page:
${page([17, 'THERE ARE BUGS IN THE MACHINE.'], [19, 'W/S WALK  A/D TURN  Q/E SIDESTEP'],
    [20, 'SPACE POKE  M MAP  N MUSIC'], [22, 'PRESS SPACE TO RUN'])}
level_pages: DEFW ${levels.map((_, i) => `level_page_${i}`).join(',')}
${levels.map(({ name }, i) => `level_page_${i}:\n${page([9, `${i + 1}0 GOTO`], [12, name])}`).join('\n')}
victory_page:
${page([4, '0/30'], [6, 'PROGRAM COMPLETE'], [8, 'EVERY BUG IS FIXED.'], [12, 'SECONDS          '], [14, 'POKES            '],
    [20, 'SPACE TO PLAY AGAIN'])}
crash_page:
  DEFW SCREEN+22*32
${string('4/10')}
${page([9, 'NOT ENOUGH MEMORY'], [12, 'SPACE TO TRY AGAIN'])}

title_art:
${overlay(titleRows)}
gun_art:
${overlay(gunRows)}
flash_art:
${overlay(flashRows)}
quarter_sine:
${bytes(quarterSine)}
quarter_spacing:
${words(quarterSpacing)}
column_angles:
${words(columnAngles)}
column_cosines:
${bytes(columnCosines)}
wall_art:
${Object.values(textures).map(rows => bytes(columnMajor(rows))).join('\n')}
; Each map is a page, in rows from the north: wall numbers, ${THING_CODE} plus a thing's kind, and
; ${START_CODE} for the start.
level_maps:
${levels.map(level => bytes(mapBytes(level))).join('\n')}

; Tables whose address must be a multiple of 256
ORG 6000H
character_table:
${bytes(characterTable)}
thing_art:
${spriteOrder.map(name => `; ${name}\n${bytes(columnMajor(outlined(sprites[name])))}`).join('\n')}
`;
})();

if (typeof window !== 'undefined') window.BUG_HUNT_ASM = BUG_HUNT_ASM;
if (typeof module !== 'undefined' && module.exports) module.exports = BUG_HUNT_ASM;
