// Hoop Universe arena, adapted from our game-preview renderer (its arena.js, copied with a few edits, each
// marked "HU edit"). Load after three-r170.js. The page must define a global R3X before init():
// { LOGOS: false, logo(abbr) -> canvas or null (drawn at centre court), nickname(i) -> baseline wordmark }.
// Added for the home page: init options `words` (the arena's printed text), `floorPaint` (draws on the floor
// texture before the court lines), `bannerKeep` (which made-up banners hang), `boardHeight` (the centre-hung
// scoreboard's height, default 70 ft) and `crowd` (the people in the seats, from people.js), and the hooks resize(w, h),
// setBoardCanvas(canvas) and pixelsPerFoot(point).
//
// Arena: an original, procedural basketball arena. Hardwood court drawn from the rule-book
// dimensions, hoops with deforming nets, shot clocks and stanchions, a two-tier seating bowl
// with an instanced crowd, courtside furniture, a centre-hung scoreboard, lights, a floor
// reflection, and one tone-mapping/grading pass. No league or sponsor marks, no real building.
// World units are feet: X = court x - 47, Y = height, Z = court y - 25 (the main camera, the
// benches and the scorer's table are on the +Z side).
// Layers: 0 = drawn by the main camera and the floor mirror; 1 = main camera only.
// Everything animated is a function of the replay time passed to frame()/updateNets().
const R3A = (() => {
  const T3 = THREE, AD = THREE_ADDONS;
  const W3 = (x, y, z = 0) => new T3.Vector3(x - 47, z, y - 25);
  const hashRng = seed => { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const lin = (hex, k = 1) => { const c = new T3.Color(hex); return [c.r * k, c.g * k, c.b * k]; };   // linear RGB triple
  const css = (hex, a = 1) => { const c = new T3.Color(hex), s = c.getHexString(); return a >= 1 ? "#" + s : `rgba(${parseInt(s.slice(0, 2), 16)},${parseInt(s.slice(2, 4), 16)},${parseInt(s.slice(4, 6), 16)},${a})`; };
  const FONT = 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

  let renderer, scene, camera, glCanvas, rt, post, postDof, fsq, reflector, dofFocus = 0;
  const hoops = [], crowdMats = [], crowdMeshes = [], ledTex = [];
  const frustum = new T3.Frustum(), projView = new T3.Matrix4();
  let boardCanvas = null, boardTex = null, boardKey = "", legacyBoard = null, clockCanvas = null, clockTex = null, clockKey = "";
  let floorCv = null, homeInfo = null, awayInfo = null, bowlMat = null;
  const MAIN_ONLY = 1;   // layer: main camera yes, floor mirror no
  // HU edit: the arena's printed text as an init option (defaults are the original text; "{ab}" = home abbreviation),
  // plus the screen material and the mirror's texel-size uniform, kept for setBoardCanvas() and resize()
  const WORDS0 = {
    apron: "SIMULATED GAME",
    led: ["SIMULATED GAME   •   ", "SIMULATED GAME  •  POSITIONS ILLUSTRATIVE  •  ", "MAKE SOME NOISE  •  {ab}  •  DE-FENSE  •  {ab}  •  GET LOUD  •  {ab}  •  "],
    banners: [["HOME", "COURT", "EST. SIM"], ["LOUD", "HOUSE", "SECTION 1"], ["DEFEND", "THE", "FLOOR"], ["{ab}", "FOREVER", "•"], ["SIXTH", "FAN", "NO. 00"],
      ["SIM", "LEAGUE", "NIGHT"], ["EVERY", "POSSESSION", "COUNTS"], ["NOT A", "REAL", "GAME"]],
  };
  let WORDS = WORDS0, boardMat = null, bannerKeep = null, lightCrowd = false, SHOW = false, crowdOpt = null;
  const reflPx = new T3.Vector2();
  const withAb = s => String(s).split("{ab}").join(homeInfo.abbr);

  // ------------------------------------------------------------ layout (feet)
  const IN = 1 / 12, LW = 2 * IN;
  // Court markings, NBA rule book (Rule 1 and the court diagram). Distances are from the inside edge of the
  // baseline / sideline; "outer"/"inner" say which edge of the 2-inch line the dimension is measured to.
  const COURT = {
    length: 94, width: 50, line: LW,
    rimX: 5.25,                // ring centre from the baseline (backboard face at 4 ft + 15 in)
    boardX: 4,
    laneW: 16,                 // outside edge to outside edge
    ftX: 19,                   // far (mid-court) edge of the free-throw line: 15 ft from the backboard face
    ftR: 6,                    // free-throw circle, outside radius
    centreR: 6, centreR2: 2,   // centre circles, outside radii
    threeR: 23.75,             // arc, outside edge, from the ring centre
    threeCorner: 3,            // corner lines: outside edge 3 ft from the sideline (22 ft from the ring centre)
    restricted: 4,             // restricted-area arc, inside edge, from the ring centre
    laneMarks: [7, 8, 11, 14], // lane-space marks, 6 in long, outside the lane lines
    hash28: 28, hash28Len: 3,  // coaches'-box / team-bench marks: 28 ft from each baseline, 3 ft onto the court
    ldbBaseline: 3,            // lower-defensive-box marks on the baseline: 3 ft outside the lane lines, 6 in long
    ldbX: 13,                  // and beside the lane, 13 ft from the baseline, 6 in long
    subBox: 4,                 // substitution-box marks: 4 ft each side of mid-court, out of bounds on the table side
  };
  const AX = 8, AY = 8, PXF = 36;                 // hardwood apron around the lines (ft), texture pixels per foot
  const FW = 94 + 2 * AX, FH = 50 + 2 * AY;
  const LB = { hx: 64, hz: 38, rad: 18, rows: 16, dep: 2.8, rise: 1.35, y0: 3.0, yFloor: 0, lower: true };
  const UB = { hx: LB.hx + LB.rows * LB.dep - 4, hz: LB.hz + LB.rows * LB.dep - 4, rad: LB.rad + LB.rows * LB.dep - 4,
    rows: 14, dep: 2.6, rise: 1.9, y0: 35.6, yFloor: 29.5, lower: false };
  const LAMP_Y = 90, ROOF_Y = 104, LAMP_ROWS = [18, 42], LAMP_PITCH = 10, LAMP_N = 9;
  let BOARD_Y = 70;   // HU edit: centre-hung scoreboard height (screen centre, ft), from the boardHeight init option
  const CAMS = { main: [0, 31, 77.3] };          // the main broadcast position: a gondola on the upper-deck fascia, near side

  // ------------------------------------------------------------ floor texture
  function floorCanvas(home, homeAbbr, awayAbbr, floorPaint) {   // HU edit: floorPaint argument
    const cv = document.createElement("canvas");
    cv.width = FW * PXF; cv.height = FH * PXF;
    const g = cv.getContext("2d"), r = hashRng(9001), C = COURT;
    const X = x => (x + AX) * PXF, Y = y => (y + AY) * PXF;
    // maple strips along the length: 2.25 in wide, staggered joints, slight per-board tone
    const strip = 0.1875 * PXF;
    for (let row = 0, y0 = 0; y0 < cv.height; row++, y0 += strip) {
      let x0 = -r() * 6 * PXF;
      while (x0 < cv.width) {
        const len = (3 + r() * 6) * PXF, tone = r();
        g.fillStyle = `hsl(${30.5 + r() * 3.5}, ${40 + r() * 8}%, ${65.5 + tone * 5.5}%)`;
        g.fillRect(x0, y0, len + 1, strip + .5);
        for (let k = 0; k < 2; k++) {   // grain: long low-contrast streaks
          g.strokeStyle = `rgba(120,76,34,${0.03 + r() * 0.05})`; g.lineWidth = 0.6 + r() * 0.9;
          const yy = y0 + r() * strip; g.beginPath(); g.moveTo(x0, yy);
          g.bezierCurveTo(x0 + len * .33, yy + (r() - .5) * 2, x0 + len * .66, yy + (r() - .5) * 2, x0 + len, yy + (r() - .5) * 1.5); g.stroke();
        }
        g.fillStyle = "rgba(70,42,16,.22)"; g.fillRect(x0, y0, 1, strip);   // board end joint
        x0 += len;
      }
      g.fillStyle = "rgba(80,50,20,.10)"; g.fillRect(0, y0, cv.width, 1);
    }
    const paint = a => css(home, a);
    // a darker stain inside each three-point line (keeps the wood grain)
    const a3 = Math.asin((25 - C.threeCorner) / C.threeR), x3 = C.rimX + C.threeR * Math.cos(a3);
    for (const right of [false, true]) {
      const bx = right ? 94 : 0, d = right ? -1 : 1, hx = bx + d * C.rimX;
      g.beginPath(); g.moveTo(X(bx), Y(C.threeCorner)); g.lineTo(X(bx + d * x3), Y(C.threeCorner));
      if (right) g.arc(X(hx), Y(25), C.threeR * PXF, Math.PI + a3, Math.PI - a3, true); else g.arc(X(hx), Y(25), C.threeR * PXF, -a3, a3, false);
      g.lineTo(X(bx), Y(50 - C.threeCorner)); g.closePath();
      g.fillStyle = "rgba(104,62,24,.13)"; g.fill();
    }
    // painted apron (out of bounds) and lanes in the home colour
    g.fillStyle = paint(.94);
    g.fillRect(0, 0, cv.width, Y(0)); g.fillRect(0, Y(50), cv.width, cv.height - Y(50));
    g.fillRect(0, Y(0), X(0), Y(50) - Y(0)); g.fillRect(X(94), Y(0), cv.width - X(94), Y(50) - Y(0));
    for (const right of [false, true]) { g.fillStyle = paint(.9); g.fillRect(X(right ? 94 - C.ftX : 0), Y(25 - C.laneW / 2), C.ftX * PXF, C.laneW * PXF); }
    // a little wood grain through the paint
    g.globalAlpha = .05; g.globalCompositeOperation = "lighter";
    for (let y0 = 0; y0 < cv.height; y0 += strip * 2) { g.fillStyle = r() < .5 ? "#fff" : "#888"; g.fillRect(0, y0, cv.width, 1); }
    g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
    // centre court: the home logo (local real-look mode), or a stained disc with the abbreviation
    const hl = R3X.logo(homeAbbr);
    if (hl) {
      const s0 = 11.5 * PXF / Math.max(hl.width, hl.height);
      g.drawImage(hl, X(47) - hl.width * s0 / 2, Y(25) - hl.height * s0 / 2, hl.width * s0, hl.height * s0);
    } else {
      g.save();
      g.fillStyle = paint(.9); g.beginPath(); g.arc(X(47), Y(25), (C.centreR - LW) * PXF, 0, 7); g.fill();
      g.strokeStyle = "rgba(255,255,255,.8)"; g.lineWidth = .08 * PXF;
      g.beginPath(); g.arc(X(47), Y(25), 4.5 * PXF, 0, 7); g.stroke();
      for (let k = 0; k < 24; k++) {
        const a = k / 24 * Math.PI * 2; g.beginPath();
        g.moveTo(X(47) + Math.cos(a) * 4.7 * PXF, Y(25) + Math.sin(a) * 4.7 * PXF);
        g.lineTo(X(47) + Math.cos(a) * 5.35 * PXF, Y(25) + Math.sin(a) * 5.35 * PXF); g.stroke();
      }
      g.fillStyle = "rgba(255,255,255,.94)"; g.font = `800 ${2.7 * PXF}px ${FONT}`;
      g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(homeAbbr, X(47), Y(25) + .12 * PXF);
      g.restore();
    }
    // team logos on the apron in front of each bench (home left, away right; local real-look mode)
    for (const [ab, x] of [[homeAbbr, 16], [awayAbbr, 78]]) {
      const im = R3X.logo(ab); if (!im) continue;
      const s1 = 3.4 * PXF / Math.max(im.width, im.height);
      g.drawImage(im, X(x) - im.width * s1 / 2, Y(52.6) - im.height * s1 / 2, im.width * s1, im.height * s1);
    }
    // baseline wordmarks: the home team's name (its abbreviation when logos are off), read from inside the court
    const word = (R3X.nickname(0) || homeAbbr).split("").join(" ");
    for (const right of [false, true]) {
      g.save(); g.fillStyle = "rgba(255,255,255,.93)"; g.textAlign = "center"; g.textBaseline = "middle";
      let px = 3.5 * PXF; g.font = `800 ${px}px ${FONT}`;
      const wmax = 36 * PXF, w = g.measureText(word).width; if (w > wmax) { px *= wmax / w; g.font = `800 ${px}px ${FONT}`; }
      g.translate(X(right ? 98.3 : -4.3), Y(25)); g.rotate(right ? Math.PI / 2 : -Math.PI / 2); g.fillText(word, 0, 0); g.restore();
    }
    // the simulation notice on the far apron, upright for the main camera
    g.save(); g.fillStyle = "rgba(255,255,255,.62)"; g.font = `800 ${1.5 * PXF}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle";
    for (const x of [23.5, 70.5]) g.fillText(withAb(WORDS.apron), X(x), Y(-2.1));   // HU edit: text from the words option
    g.restore();
    // HU edit: the page's own floor painting (court feet -> texture pixels via X, Y), under the court lines
    if (floorPaint) { g.save(); floorPaint(g, X, Y, PXF); g.restore(); }

    // ---- lines: 2 in wide; every stroke below is given by its centre line
    g.strokeStyle = "rgba(255,255,255,.96)"; g.lineWidth = LW * PXF; g.lineCap = "butt"; g.lineJoin = "miter";
    const h = LW / 2;
    const seg = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(X(x0), Y(y0)); g.lineTo(X(x1), Y(y1)); g.stroke(); };
    const arc = (cx0, cy0, rad, a0, a1, ccw = false, dash = null) => { g.setLineDash(dash ? dash.map(v => v * PXF) : []); g.beginPath(); g.arc(X(cx0), Y(cy0), rad * PXF, a0, a1, ccw); g.stroke(); g.setLineDash([]); };
    // boundary lines lie outside the 94 x 50 playing area
    g.strokeRect(X(-h), Y(-h), (94 + LW) * PXF, (50 + LW) * PXF);
    seg(47, 0, 47, 50);                                         // division line
    arc(47, 25, C.centreR - h, 0, Math.PI * 2); arc(47, 25, C.centreR2 - h, 0, Math.PI * 2);
    for (const right of [false, true]) {
      const bx = right ? 94 : 0, d = right ? -1 : 1, hx = bx + d * C.rimX, P = v => bx + d * v;
      const l0 = 25 - C.laneW / 2 + h, l1 = 25 + C.laneW / 2 - h, ft = C.ftX - h;
      seg(P(0), l0, P(C.ftX), l0); seg(P(0), l1, P(C.ftX), l1); seg(P(ft), l0 - h, P(ft), l1 + h);   // lane lines and free-throw line
      // free-throw circle: solid toward mid-court, broken inside the lane
      const cxF = P(C.ftX), rF = C.ftR - h, dashLen = Math.PI * rF / 14.5;
      if (right) { arc(cxF, 25, rF, Math.PI / 2, 3 * Math.PI / 2); arc(cxF, 25, rF, -Math.PI / 2, Math.PI / 2, false, [dashLen, dashLen]); }
      else { arc(cxF, 25, rF, -Math.PI / 2, Math.PI / 2); arc(cxF, 25, rF, Math.PI / 2, 3 * Math.PI / 2, false, [dashLen, dashLen]); }
      // three-point line: corner lines 3 ft from the sidelines, then the 23 ft 9 in arc
      const rT = C.threeR - h, yc = C.threeCorner + h, aT = Math.asin((25 - yc) / rT), xT = C.rimX + rT * Math.cos(aT);
      g.beginPath(); g.moveTo(X(P(0)), Y(yc)); g.lineTo(X(P(xT)), Y(yc));
      if (right) g.arc(X(hx), Y(25), rT * PXF, Math.PI + aT, Math.PI - aT, true); else g.arc(X(hx), Y(25), rT * PXF, -aT, aT, false);
      g.lineTo(X(P(0)), Y(50 - yc)); g.stroke();
      // restricted area: 4 ft arc from the ring centre, joined to the backboard line by two short straights
      const rR = C.restricted + h;
      if (right) arc(hx, 25, rR, Math.PI / 2, 3 * Math.PI / 2); else arc(hx, 25, rR, -Math.PI / 2, Math.PI / 2);
      seg(P(C.boardX), 25 - rR, P(C.rimX), 25 - rR); seg(P(C.boardX), 25 + rR, P(C.rimX), 25 + rR);
      // lane-space marks (outside the lane lines)
      for (const m of C.laneMarks) { seg(P(m + h), l0 - h, P(m + h), l0 - h - .5); seg(P(m + h), l1 + h, P(m + h), l1 + h + .5); }
      // lower defensive box: marks on the baseline 3 ft outside the lane, and beside the lane 13 ft out
      const lb0 = 25 - C.laneW / 2 - C.ldbBaseline, lb1 = 25 + C.laneW / 2 + C.ldbBaseline;
      seg(P(0), lb0, P(.5), lb0); seg(P(0), lb1, P(.5), lb1);
      seg(P(C.ldbX), lb0, P(C.ldbX), lb0 - .5); seg(P(C.ldbX), lb1, P(C.ldbX), lb1 + .5);
      // 28-ft marks: 3 ft onto the court from both sidelines; on the bench side they also bound the team bench area
      seg(P(C.hash28), 0, P(C.hash28), C.hash28Len); seg(P(C.hash28), 50 - C.hash28Len, P(C.hash28), 50 + 4.5);
    }
    for (const s of [-1, 1]) seg(47 + s * C.subBox, 50 + LW, 47 + s * C.subBox, 50 + 3);   // substitution box
    return cv;
  }
  // what the floor texture holds at a court position (for the dimension check): "line", "paint" or "wood"
  function probeFloor(x, y) {
    if (!floorCv) return null;
    const d = floorCv.getContext("2d").getImageData(Math.round((x + AX) * PXF - .5), Math.round((y + AY) * PXF - .5), 1, 1).data;
    const hc = new T3.Color(homeInfo.color).getHexString(), pr = [0, 2, 4].map(i => parseInt(hc.slice(i, i + 2), 16));
    const off = Math.abs(d[0] - pr[0]) + Math.abs(d[1] - pr[1]) + Math.abs(d[2] - pr[2]);
    return Math.min(d[0], d[1], d[2]) > 222 ? "line" : off < 75 ? "paint" : "wood";
  }

  // ------------------------------------------------------------ small canvases: LED boards, clocks, banners, net
  function ledTexture(homeCol, w, h, variant) {
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const g = cv.getContext("2d");
    g.fillStyle = "#050507"; g.fillRect(0, 0, w, h);
    g.fillStyle = css(homeCol); g.globalAlpha = variant === 0 ? .5 : .62; g.fillRect(0, 0, w, h); g.globalAlpha = 1;
    g.font = `800 ${h * .56}px ${FONT}`; g.textBaseline = "middle";
    const msg = withAb(WORDS.led[variant]);   // HU edit: text from the words option (defaults are the original three)
    let x = 8; g.fillStyle = "#ffffff";
    if (variant === 2 && R3X.LOGOS) {
      // team logos and nicknames (local real-look mode)
      const items = [[homeInfo.abbr, R3X.nickname(0)], [awayInfo.abbr, R3X.nickname(1)]];
      let k = 0;
      while (x < w - 60) {
        const [a2, nm] = items[k++ % 2], im = R3X.logo(a2);
        if (im) { const sc_ = h * .8 / im.height; g.drawImage(im, x, h * .1, im.width * sc_, im.height * sc_); x += im.width * sc_ + 10; }
        g.fillText(nm + "   ", x, h * .54); x += g.measureText(nm + "   ").width;
      }
    } else {
      // a whole number of repeats, so the scrolling texture wraps without a seam
      const mw = g.measureText(msg).width, n = Math.max(1, Math.round(w / mw));
      g.save(); g.scale(w / (mw * n), 1); for (let k = 0; k < n; k++) g.fillText(msg, k * mw, h * .54); g.restore();
    }
    g.fillStyle = "rgba(0,0,0,.22)"; for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);   // LED rows
    const t = new T3.CanvasTexture(cv); t.colorSpace = T3.SRGBColorSpace; t.wrapS = T3.RepeatWrapping; t.anisotropy = 8;
    ledTex.push(t);
    return t;
  }
  function bannerTexture(home) {
    const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 256;
    const g = cv.getContext("2d");
    const texts = WORDS.banners.slice(0, 8).map(t => t.map(withAb));   // HU edit: 8 tiles of 3 lines from the words option
    texts.forEach((t, i) => {
      const x = i * 128, inv = i % 2 === 1;
      g.fillStyle = inv ? "#e9e6dc" : css(home); g.fillRect(x, 0, 128, 256);
      g.fillStyle = inv ? css(home) : "#e9e6dc"; g.fillRect(x + 6, 6, 116, 5); g.fillRect(x + 6, 238, 116, 5);
      g.textAlign = "center"; g.textBaseline = "middle";
      t.forEach((ln, j) => {
        let px = j === 2 ? 17 : 30; g.font = `800 ${px}px ${FONT}`;
        const w = g.measureText(ln).width; if (w > 108) { px *= 108 / w; g.font = `800 ${px}px ${FONT}`; }
        g.fillText(ln, x + 64, [84, 128, 190][j]);
      });
      g.beginPath(); g.moveTo(x, 256); g.lineTo(x + 64, 244); g.lineTo(x + 128, 256); g.fillStyle = "#000"; g.fill();   // swallow-tail cut (black = dark hall behind)
    });
    const t = new T3.CanvasTexture(cv); t.colorSpace = T3.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }
  // The suites' windows: 48 ft of wall a tile, four rooms, each with its own warm light, a counter, a screen and a few guests.
  function suiteTexture() {
    const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 128;
    const g = cv.getContext("2d"), r = hashRng(77);
    g.fillStyle = "#0a0b0e"; g.fillRect(0, 0, 1024, 128);
    for (let k = 0; k < 4; k++) {
      const x = k * 256 + 8, w = 240, warm = ["#ffd7a0", "#ffc27a", "#ffe3bd", "#ffcf94"][k], lit = [.8, .5, .95, .62][k];
      const gr = g.createLinearGradient(0, 8, 0, 120); gr.addColorStop(0, warm); gr.addColorStop(.35, "#8a5a2c"); gr.addColorStop(1, "#2a1a0e");
      g.globalAlpha = lit; g.fillStyle = gr; g.fillRect(x, 8, w, 112); g.globalAlpha = 1;
      g.fillStyle = "rgba(255,246,225,.95)"; for (let j = 0; j < 5; j++) g.fillRect(x + 24 + j * 46, 12, 16, 4);                      // downlights
      g.fillStyle = ["#7fb4ff", "#ff9d5c", "#9fe0c0", "#7fb4ff"][k]; g.globalAlpha = .75; g.fillRect(x + 150 - k * 22, 30, 44, 24); g.globalAlpha = 1;   // a screen on the back wall
      for (let j = 0; j < 6; j++) {                                                                                                    // guests, backlit
        const px = x + 20 + j * 37 + r() * 16, t = 58 + r() * 14; if (r() < .25) continue;
        g.fillStyle = `rgba(${18 + r() * 30},${12 + r() * 18},${10 + r() * 16},.94)`; g.beginPath(); g.arc(px, t, 7.5, 0, 7); g.fill(); g.beginPath(); g.ellipse(px, t + 30, 14, 24, 0, 0, 7); g.fill();
      }
      g.fillStyle = "rgba(14,12,12,.92)"; g.fillRect(x, 98, w, 22);                                                                     // the front ledge
      g.fillStyle = "#0a0b0e"; for (let j = 1; j < 3; j++) g.fillRect(x + j * w / 3 - 2, 8, 4, 112);                                     // mullions
    }
    const t = new T3.CanvasTexture(cv); t.colorSpace = T3.SRGBColorSpace; t.wrapS = T3.RepeatWrapping; t.anisotropy = 8;
    return t;
  }
  function netTexture() {
    const cv = document.createElement("canvas"); cv.width = 256; cv.height = 256;
    const g = cv.getContext("2d"); g.clearRect(0, 0, 256, 256);
    g.strokeStyle = "#fff"; g.lineWidth = 7; g.lineCap = "round";
    const NX = 6, NY = 5, cw = 256 / NX, ch = 256 / NY;   // diamonds: NX per repeat, NY rows
    for (let j = 0; j < NY; j++) for (let i = -1; i <= NX; i++) {
      const x0 = (i + (j % 2) * .5) * cw, y0 = j * ch;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + cw / 2, y0 + ch); g.moveTo(x0 + cw, y0); g.lineTo(x0 + cw / 2, y0 + ch); g.stroke();
    }
    g.lineWidth = 9; g.beginPath(); g.moveTo(0, 3); g.lineTo(256, 3); g.stroke();
    const t = new T3.CanvasTexture(cv); t.colorSpace = T3.SRGBColorSpace; t.wrapS = T3.RepeatWrapping; t.anisotropy = 8;
    return t;
  }
  function glowTexture() {
    const cv = document.createElement("canvas"); cv.width = cv.height = 64;
    const g = cv.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.25, "rgba(255,255,255,.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new T3.CanvasTexture(cv);
  }

  // ------------------------------------------------------------ hoops
  function buildHoop(right, homeCol) {
    const grp = new T3.Group(), d = right ? -1 : 1, bx = right ? 94 : 0;
    // static parts are merged per material: few draw calls in each of the shadow, mirror and main passes.
    // "mirror" parts are the large ones worth a floor reflection; the small trim is drawn by the main camera only
    const buckets = new Map();
    const put = (geo, mat, o = {}) => {
      const k = mat.uuid + (o.mirror ? "m" : "") + (o.shadow ? "s" : "");
      if (!buckets.has(k)) buckets.set(k, { mat, o, geos: [] });
      buckets.get(k).geos.push(geo);
    };
    const boxAt = (w, h, dp, pos, mat, o) => put(new T3.BoxGeometry(w, h, dp).translate(pos.x, pos.y, pos.z), mat, o);
    const beam = (a, b, w, h, mat, o) => put(new T3.BoxGeometry(a.distanceTo(b), h, w).rotateZ(Math.atan2(b.y - a.y, b.x - a.x)).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), mat, o);
    const glass = new T3.MeshPhysicalMaterial({ color: 0xe9f6ff, roughness: .03, metalness: 0, transparent: true, opacity: .17, envMapIntensity: 2.2, clearcoat: 1, clearcoatRoughness: .04, depthWrite: false });
    const white = new T3.MeshBasicMaterial({ color: new T3.Color(.86, .86, .86) });
    const padMat = new T3.MeshStandardMaterial({ color: homeCol, roughness: .82, metalness: 0 });
    const cartMat = new T3.MeshStandardMaterial({ color: 0x15171c, roughness: .55, metalness: .25 });
    const steel = new T3.MeshStandardMaterial({ color: 0x8b9199, roughness: .34, metalness: .85 });
    const darkSteel = new T3.MeshStandardMaterial({ color: 0x23262b, roughness: .5, metalness: .6 });
    const rimMat = new T3.MeshStandardMaterial({ color: 0xe2501a, roughness: .38, metalness: .35, emissive: 0x220800 });
    const lightMat = new T3.MeshBasicMaterial({ color: 0x1a0505 });
    const big = { mirror: true, shadow: true };
    // glass board, 6 ft x 3.5 ft, front face 4 ft inside the baseline, lower edge 9 ft 6 in up
    const board = new T3.Mesh(new T3.BoxGeometry(.1, 3.5, 6), glass); board.position.copy(W3(bx + d * 3.95, 25, 11.25)); board.renderOrder = 2; grp.add(board);
    const fx = bx + d * 4.012;
    // border and shooter's square (24 x 18 in, lower edge level with the ring), 2 in lines
    boxAt(.02, LW, 6, W3(fx, 25, 13 - IN), white); boxAt(.02, LW, 6, W3(fx, 25, 9.5 + IN), white);
    for (const s of [-1, 1]) boxAt(.02, 3.5, LW, W3(fx, 25 + s * (3 - IN), 11.25), white);
    boxAt(.02, LW, 2, W3(fx, 25, 11.5 - IN), white); boxAt(.02, LW, 2, W3(fx, 25, 10 + IN), white);
    for (const s of [-1, 1]) boxAt(.02, 1.5, LW, W3(fx, 25 + s * (1 - IN), 10.75), white);
    // steel frame behind the glass edge, and the light strip that turns red when a period ends
    const bkx = bx + d * 3.84;
    boxAt(.12, .14, 6.2, W3(bkx, 25, 13.05), steel); boxAt(.12, .14, 6.2, W3(bkx, 25, 9.45), steel);
    for (const s of [-1, 1]) boxAt(.12, 3.7, .14, W3(bkx, 25 + s * 3.05, 11.25), steel);
    const lx = bx + d * 3.97;
    boxAt(.06, .13, 5.84, W3(lx, 25, 12.86), lightMat); boxAt(.06, .13, 5.84, W3(lx, 25, 9.66), lightMat);
    for (const s of [-1, 1]) boxAt(.06, 3.3, .13, W3(lx, 25 + s * 2.86, 11.25), lightMat);
    // padding along the lower edge and up the lower corners
    boxAt(.36, .34, 6.2, W3(bx + d * 3.95, 25, 9.42), padMat, big);
    for (const s of [-1, 1]) boxAt(.36, 1.3, .2, W3(bx + d * 3.95, 25 + s * 3.06, 10.1), padMat, big);
    // rim group: pivots at the board for the breakaway flex
    const rimGrp = new T3.Group(); rimGrp.position.copy(W3(bx + d * 4.05, 25, 10)); grp.add(rimGrp);
    const rimParts = [new T3.TorusGeometry(.75 + .026, .04, 10, 44).rotateX(Math.PI / 2).translate(d * 1.2, 0, 0),
      new T3.BoxGeometry(.06, .42, .62).translate(0, -.12, 0), new T3.BoxGeometry(.5, .07, .5).translate(d * .22, -.02, 0)];
    for (const s of [-1, 1]) rimParts.push(new T3.BoxGeometry(.6, .05, .05).rotateZ(d * .55).rotateY(-s * d * .28).translate(d * .33, -.2, s * .33));
    const rim = new T3.Mesh(AD.mergeGeometries(rimParts), rimMat); rim.castShadow = true; rimGrp.add(rim);
    // net: a deforming tube with a woven alpha texture (18 in long, 12 loops)
    const NC = 16, NL = 7, nv = (NC + 1) * NL, pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = [];
    const restR = [], restY = [];
    for (let k = 0; k < NL; k++) {
      const lv = k / (NL - 1);
      restR.push(.74 - .40 * Math.pow(lv, .8) + .05 * lv * lv); restY.push(-.02 - 1.5 * lv);
      for (let i = 0; i <= NC; i++) { const v = k * (NC + 1) + i; uv[v * 2] = i / NC * 2; uv[v * 2 + 1] = 1 - lv; }
    }
    for (let k = 0; k < NL - 1; k++) for (let i = 0; i < NC; i++) {
      const a = k * (NC + 1) + i, b = a + 1, c = a + NC + 1, e = c + 1; idx.push(a, c, b, b, c, e);
    }
    const ng = new T3.BufferGeometry();
    ng.setAttribute("position", new T3.BufferAttribute(pos, 3)); ng.setAttribute("uv", new T3.BufferAttribute(uv, 2)); ng.setIndex(idx);
    const netMat = new T3.MeshBasicMaterial({ map: netTexture(), color: new T3.Color(.92, .92, .92), side: T3.DoubleSide, alphaTest: .32, alphaToCoverage: true });
    const net = new T3.Mesh(ng, netMat); net.position.set(d * 1.2, 0, 0); net.frustumCulled = false; rimGrp.add(net);
    // stanchion: padded base cart behind the baseline, mast, boom to the board, a brace
    boxAt(4.4, 3.3, 4.6, W3(bx - d * 7.7, 25, 1.65), cartMat, big);
    boxAt(.34, 3.0, 4.7, W3(bx - d * 5.45, 25, 1.6), padMat, big);                               // padded front of the cart
    boxAt(1.0, .5, 4.9, W3(bx - d * 7.7, 25, 3.5), darkSteel);
    beam(W3(bx - d * 8.6, 25, 3.3), W3(bx - d * 7.9, 25, 11.9), 1.15, .95, cartMat, big);         // mast
    beam(W3(bx - d * 8.1, 25, 11.75), W3(bx + d * 3.7, 25, 11.3), .62, .62, cartMat, big);         // boom
    beam(W3(bx - d * 7.4, 25, 6.2), W3(bx - d * 1.0, 25, 10.9), .3, .3, steel, { shadow: true });  // brace
    boxAt(.3, 1.5, 1.3, W3(bx + d * 3.62, 25, 10.7), darkSteel);                                  // board mount
    // shot clock above the board: a dark housing with a display on the court side and on the back
    boxAt(.2, 1.1, .2, W3(bx + d * 3.6, 25, 13.5), darkSteel);
    boxAt(.6, 1.8, 2.8, W3(bx + d * 3.6, 25, 14.9), darkSteel);
    const dispMat = new T3.MeshBasicMaterial({ map: clockTex });
    for (const s of [1, -1]) { const c = W3(bx + d * (3.6 + s * .31), 25, 14.9); put(new T3.PlaneGeometry(2.6, 1.6).rotateY((d * s > 0 ? 1 : -1) * Math.PI / 2).translate(c.x, c.y, c.z), dispMat); }
    boxAt(.5, .12, 2.6, W3(bx + d * 3.6, 25, 15.87), lightMat);
    for (const { mat, o, geos } of buckets.values()) {
      const m = new T3.Mesh(AD.mergeGeometries(geos), mat);
      m.castShadow = !!o.shadow; if (!o.mirror) m.layers.set(MAIN_ONLY);
      grp.add(m);
    }
    hoops.push({ right, d, rimGrp, net, restR, restY, NC, NL, lightMat });
    return grp;
  }
  // net shape at time T given the swish / rim-hit events for that hoop (ages in seconds, or null)
  function updateNets(netEvents) {
    for (const n of hoops) {
      const ev = netEvents(n.right), pos = n.net.geometry.attributes.position, swish = ev.swish, rimT = ev.rim;
      const sw = swish != null && swish >= 0 && swish < 2.2, rh = rimT != null && rimT >= 0 && rimT < 1.4;
      for (let k = 0, v = 0; k < n.NL; k++) {
        const lv = k / (n.NL - 1);
        let r = n.restR[k], y = n.restY[k], sx = 0, sz = 0, tw = 0;
        if (sw) {
          const t = swish, tk = .03 + lv * .17;                       // when the ball reaches this ring
          const pass = Math.exp(-Math.pow((t - tk) / .075, 2));       // the ball pushes the cords out as it passes
          r = Math.max(r, r + (.47 - r) * pass);
          y -= lv * .16 * Math.exp(-Math.pow((t - .2) / .1, 2));       // pulled down as the ball leaves
          const a = Math.max(0, t - .2), e = Math.exp(-a * 3.4);
          if (a > 0) {                                                // the skirt flips up, then settles with a damped sway
            y += lv * lv * .55 * Math.sin(Math.min(1, a / .3) * Math.PI) * Math.exp(-a * 4.5);
            r += lv * .1 * Math.sin(a * 16) * e;
            sx = Math.sin(a * 12.5 + k * .5) * .09 * lv * e; sz = Math.cos(a * 10.5 + k * .7) * .08 * lv * e; tw = Math.sin(a * 8) * .2 * lv * e;
          }
        }
        if (rh) { const e = Math.exp(-rimT * 3.6); sx += Math.sin(rimT * 17 + k * .7) * .12 * lv * e; sz += Math.cos(rimT * 15 + k) * .1 * lv * e; }
        for (let i = 0; i <= n.NC; i++, v++) { const a = i / n.NC * Math.PI * 2 + tw; pos.setXYZ(v, Math.cos(a) * r + sx, y, Math.sin(a) * r + sz); }
      }
      pos.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------ seating bowl
  // A tier is a rounded rectangle of rows. Sections: 0 far straight, 1 far-right corner, 2 right end,
  // 3 near-right corner, 4 near straight, 5 near-left corner, 6 left end, 7 far-left corner. A point is
  // (section, v, d): v = feet along a straight or the fraction of a corner's quarter turn, d = radial offset.
  function ringOf(t) {
    const sx = t.hx - t.rad, sz = t.hz - t.rad, H = Math.PI / 2;
    return [
      { len: 2 * sx, o: [-sx, -t.hz], dir: [1, 0], n: [0, -1] }, { cx: sx, cz: -sz, a0: -H },
      { len: 2 * sz, o: [t.hx, -sz], dir: [0, 1], n: [1, 0] }, { cx: sx, cz: sz, a0: 0 },
      { len: 2 * sx, o: [sx, t.hz], dir: [-1, 0], n: [0, 1] }, { cx: -sx, cz: sz, a0: H },
      { len: 2 * sz, o: [-t.hx, sz], dir: [0, -1], n: [-1, 0] }, { cx: -sx, cz: -sz, a0: 2 * H },
    ];
  }
  function ringPt(t, sec, v, d) {
    if (sec.len != null) return [sec.o[0] + sec.dir[0] * v + sec.n[0] * d, sec.o[1] + sec.dir[1] * v + sec.n[1] * d, sec.n[0], sec.n[1]];
    const a = sec.a0 + v * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    return [sec.cx + (t.rad + d) * c, sec.cz + (t.rad + d) * s, c, s];
  }
  const spillAt = (x, z) => { const dx = Math.max(0, Math.abs(x) - 47), dz = Math.max(0, Math.abs(z) - 25); return .15 + .9 * Math.exp(-Math.hypot(dx, dz) / 22); };
  const TUNNEL_ROWS = 6, TUNNEL_HALF = 4.5, AISLE_HALF = 1.8;
  // cells of one row of one section: [v0, v1, type] with type "seat", "aisle" or "tunnel"
  function rowCells(t, si, sec, k) {
    const gaps = [];
    if (sec.len != null) {
      const nb = Math.max(1, Math.round(sec.len / 23));
      for (let j = 0; j <= nb; j++) {
        const c = j * sec.len / nb, tun = t.lower && (si === 0 || si === 4) && j % 2 === 1 && k < TUNNEL_ROWS;
        gaps.push([c - (tun ? TUNNEL_HALF : AISLE_HALF), c + (tun ? TUNNEL_HALF : AISLE_HALF), tun ? "tunnel" : "aisle"]);
      }
      return cellsFrom(gaps, sec.len);
    }
    const arc = (t.rad + (k + .5) * t.dep) * Math.PI / 2, ha = AISLE_HALF / arc;
    for (const f of (t.lower ? [0, .5, 1] : [0, 1 / 3, 2 / 3, 1])) gaps.push([f - ha, f + ha, "aisle"]);
    return cellsFrom(gaps, 1);
  }
  function cellsFrom(gaps, len) {
    const out = []; let p = 0;
    for (const [a, b, type] of gaps) {
      const a1 = Math.max(0, a), b1 = Math.min(len, b);
      if (a1 > p + 1e-6) out.push([p, a1, "seat"]);
      out.push([a1, b1, type]); p = b1;
    }
    if (p < len - 1e-6) out.push([p, len, "seat"]);
    return out;
  }

  // crowd figures: instanced, moved in the vertex shader. The bodies come from the `crowd` option (people.js, crowdFigures); without it the
  // seats are empty. part ids: 0 seat, 1 trunk and head, 3/4 arms at -x and +x, 5 thighs, 6 shins and feet, 9 equipment
  function figure(f, seat, gear = []) {
    const extra = [...(seat ? [[0, new T3.BoxGeometry(1.6, 1.5, .18).translate(0, 1.98, -.66)], ...(seat > 1 ? [[0, new T3.BoxGeometry(1.6, .16, 1.15).translate(0, 1.3, -.05)]] : [])] : []), ...gear.map(g => [9, g])];
    const names = { position: "pos", normal: "nrm", posB: "posB", nrmB: "nrmB" }, A = { position: [], normal: [], posB: [], nrmB: [], body: [], part: [] }, I = f ? [...f.idx] : [];
    if (f) { for (const k in names) A[k].push(...f[names[k]]); A.body.push(...f.body); A.part.push(...f.part); }
    for (const [part, g] of extra) {
      const at = A.part.length, p = g.attributes.position, n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) { for (const k of ["position", "posB"]) A[k].push(p.getX(i), p.getY(i), p.getZ(i)); for (const k of ["normal", "nrmB"]) A[k].push(n.getX(i), n.getY(i), n.getZ(i)); A.body.push(0, 0, 0, 0); A.part.push(part); }
      for (const v of g.index.array) I.push(at + v);
    }
    const g = new T3.BufferGeometry(); g.setIndex(I);
    for (const k in A) g.setAttribute(k, new T3.BufferAttribute(new Float32Array(A[k]), k === "part" ? 1 : k === "body" ? 4 : 3));
    return g;
  }
  // What a figure wears, from its seed. p, n: position and normal in the seat; near: 1 up close, where faces are drawn.
  const CROWD_LOOK = `
    uniform vec3 uSeat; uniform vec3 uHaze; uniform float uGain; uniform vec3 uEyes[2]; uniform vec2 uCut; uniform vec3 uShoulder[2]; uniform vec3 uElbow[2];
    vec3 look(vec3 p, vec3 n, vec4 body, float part, float seed, float who, vec3 shirt, float near) {
      float h2 = fract(seed * 57.31 + .13), h3 = fract(seed * 113.17 + .71), h4 = fract(seed * 7.77 + .37), h5 = fract(seed * 311.7 + .29), h6 = fract(seed * 431.3 + .57);
      vec3 skin = mix(vec3(.105, .055, .034), vec3(.60, .39, .28), pow(h5, .75));
      vec3 hair = mix(vec3(.012, .01, .008), vec3(.22, .13, .05), step(.62, h2) * h3);
      hair = mix(hair, vec3(.2, .19, .18), step(.93, h4));
      vec3 pants = h2 < .5 ? vec3(.022, .028, .05) : h2 < .82 ? vec3(.012) : vec3(.16, .13, .09);
      #ifdef STATIC_POSE
        pants = h2 < .6 ? vec3(.03, .034, .045) : vec3(.075, .07, .06);
      #endif
      vec3 base; float arm = body.x, rest = body.w;
      if (part < .5) base = uSeat;
      else if (part > 8.5) base = n.z > .6 ? vec3(.12, .14, .2) : vec3(.016);   // camera body; a glint of glass on the lens front
      else if (body.y > .3) {
        bool man = who < .5, cap = man && h5 > .74;
        vec3 e = who < .5 ? uEyes[0] : uEyes[1]; vec2 d = vec2(abs(p.x) - abs(e.x), p.y - e.y); float front = smoothstep(e.z - .3, e.z - .1, p.z);
        float line = man ? (h3 > .9 ? .3 : 0.) : mix(-.04, .05, front);                // bald for a few
        base = skin;
        base *= 1. - .88 * near * front * smoothstep(1., .6, length(d / vec2(.058, .032)));                               // eyes
        base = mix(base, hair, .8 * near * front * smoothstep(1., .5, length((d - vec2(.0, .088 + .2 * d.x)) / vec2(.08, .022))));  // brows
        base = mix(base, skin * vec3(.45, .26, .25), .85 * near * front * smoothstep(1., .5, length(vec2(p.x, p.y - e.y + .24 - (h2 < .7 ? 2.6 : 0.) * p.x * p.x) / vec2(.09, .024))));   // mouth
        if (man && h4 < .35) base = mix(base, hair, .55 * front * smoothstep(e.y - .16, e.y - .24, p.y));               // beard
        if (body.z > line) base = cap ? shirt * (body.z < line + .035 ? .4 : .9) : hair;
        else if (cap && p.y > e.y + .13 && body.z > -.5) base = shirt * .8;                                             // its brim
      }
      else if (arm > .04) {
        vec3 a = who < .5 ? uShoulder[0] : uShoulder[1], up = (who < .5 ? uElbow[0] : uElbow[1]) - a;                    // the hem of a short sleeve is square to the upper arm
        bool bare = h4 < .42 ? arm > 1.05 || dot(vec3(abs(p.x), p.yz) - a, up) > .68 * dot(up, up) : arm > 1.93;
        base = bare ? skin : shirt * (h6 < .2 ? 1.9 : 1.);
      }                    // short or long sleeves; some in another tone
      else if (rest < uCut.x) base = rest > uCut.y ? pants : rest < .09 ? vec3(.4) : h3 < .3 ? vec3(.3) : h3 < .7 ? vec3(.025) : shirt * .6;
      else {
        base = shirt;
        if (h6 > .86) base *= fract(rest * 3.1) < .5 ? .45 : 1.;                                                         // stripes
        else if (h6 > .74 && p.z > 0.) base = mix(base, h2 < .4 ? vec3(.42) : h2 < .7 ? vec3(.03) : shirt.gbr * .5 + .05, smoothstep(.11, .09, abs(p.x)));                     // an open jacket
        else if (h6 > .5 && p.z > 0.) {   // a print: a ring, a number, a band or a small badge
          vec2 q = vec2(p.x, rest - uCut.x - .92); float w = fract(h6 * 37.), on = w < .2 ? step(abs(length(q) - .12), .035) : w < .5 ? step(abs(abs(q.x) - .09), .04) * step(abs(q.y), .15) : w < .7 ? step(abs(q.y), .09) : step(length(q - vec2(.16, .12)), .05);
          base = mix(base, base.r + base.g + base.b > .8 ? vec3(.05) : vec3(.42), .75 * on);
        }
      }
      return base;
    }`;
  const CROWD_VS = `
    attribute vec4 aPos; attribute vec4 aCol; attribute vec4 aVar; attribute float part; attribute vec4 body; attribute vec3 posB; attribute vec3 nrmB;
    uniform float uTime; uniform float uExcite; uniform vec2 uBall; uniform vec3 uNeck[2];
    #ifdef COARSE
      varying vec3 vCol; float vLight; float vHaze;
    #else
      varying vec3 vCol; varying vec3 vN0; varying vec3 vP; varying vec4 vBody; varying float vPart; varying float vSeed; varying float vLight; varying float vHaze; varying float vWho;
    #endif
    vec3 rotX(vec3 p, vec3 piv, float a) { float c = cos(a), s = sin(a); vec3 q = p - piv; return piv + vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c); }
    vec3 rotY(vec3 p, vec3 piv, float a) { float c = cos(a), s = sin(a); vec3 q = p - piv; return piv + vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c); }
    void main() {
      float seed = aCol.a, h2 = fract(seed * 57.31 + .13), h3 = fract(seed * 113.17 + .71), h4 = fract(seed * 7.77 + .37), who = step(.54, fract(seed * 19.37 + .41));
      vec3 p = mix(position, posB, who), nr = mix(normal, nrmB, who); nr /= max(length(nr), 1e-4); float pt = part;
      float bodyOn = step(.5, pt), cy = cos(aPos.w), sy = sin(aPos.w);
      #ifndef STATIC_POSE
        float ex = uExcite * aVar.x;
        float stand = max(step(.5, aVar.z), smoothstep(0., .22, ex - (.16 + .6 * h2)));
        float armUp = stand * step(.3, h4) * smoothstep(.05, .3, ex);
        float clap = (1. - armUp) * clamp(ex * 2.2 - .1, 0., 1.) * (.55 + .45 * sin(uTime * (8.5 + 4. * h2) + seed * 31.));
        if (pt > .5 && pt < 4.5) {
          float arm = smoothstep(0., .45, body.x), fore = smoothstep(.8, 1.2, body.x), sd = pt > 3.5 ? 1. : -1.;
          if (body.x > 0.) {
            vec3 S = mix(uShoulder[0], uShoulder[1], who) * vec3(sd, 1., 1.), E = mix(uElbow[0], uElbow[1], who) * vec3(sd, 1., 1.);
            float up = step(.8, h3) * (1. - stand) * (1. - clap);       // some rest their chin or hold a drink with one arm
            float in_ = -sd * (.55 * clap + .35 * up + .5 * (h2 - .45) * (1. - stand)) * fore, bend_ = (-1.5 * up * step(0., sd) - .75 * clap - .5 * armUp - .3 * fract(h4 * 5. + sd * .25) * (1. - stand)) * fore;
            float lift = -(.25 * clap + .22 * up * step(0., sd) + armUp * (2.3 + .28 * sin(uTime * (7. + 3. * h3) + seed * 40.))) * arm; vec3 O = vec3(0.);
            p = rotX(rotX(rotY(p, E, in_), E, bend_), S, lift);
            #ifndef COARSE
              nr = rotX(rotX(rotY(nr, O, in_), O, bend_), O, lift);
            #endif
          }
          float lean = (1. - stand) * (h3 < .28 ? .26 : .05 - .14 * h4) + .025 * sin(uTime * (.55 + h2) + seed * 17.);
          p = rotX(p, vec3(0., 1.6, -.1), lean);
          p.x += .04 * sin(uTime * (.45 + h4) + seed * 29.) * (p.y - 1.4);
          if (body.y > 0.) {
            float cap = step(who, .5) * step(.74, fract(seed * 311.7 + .29)); p.z += cap * .2 * smoothstep(.0, .02, body.z) * smoothstep(.09, .02, body.z) * smoothstep(uEyes[0].z - .3, uEyes[0].z - .15, p.z);
            vec2 b = uBall - aPos.xz; float lx = cy * b.x - sy * b.y, lz = sy * b.x + cy * b.y;
            p = rotY(p, mix(uNeck[0], uNeck[1], who), body.y * (clamp(atan(lx, max(lz, .01)), -.8, .8) * (.55 + .4 * h4) + .12 * sin(uTime * .31 + seed * 23.)));
          }
          p.y += 1.3 * stand + stand * .22 * abs(sin(uTime * (5. + 2. * h2) + seed * 13.)) * clamp(ex * 2., 0., 1.);
          p.z += .7 * stand;
          float sc = aVar.y; p = vec3(p.x * sc, 1.4 + (p.y - 1.4) * sc, p.z * sc);
        } else if (pt > 4.5 && pt < 5.5) {
          p = rotX(p, vec3(p.x, 1.62, -.05), 1.4 * stand); p.y += 1.3 * stand; p.z += .7 * stand;
        } else if (pt > 5.5 && pt < 6.5) p.z -= .5 * stand;
      #else
        if (pt > .5) p.x += .03 * sin(uTime * (.5 + h4) + seed * 29.) * p.y;
        float sc = aVar.y; if (pt > .5) p *= sc;
      #endif
      p *= mix(1., step(-.5, aVar.z), bodyOn);               // an empty seat keeps only the seat
      vec3 wp = vec3(cy * p.x + sy * p.z, p.y, -sy * p.x + cy * p.z) + aPos.xyz;
      vec3 n = vec3(cy * nr.x + sy * nr.z, nr.y, -sy * nr.x + cy * nr.z);
      // baked arena light: spill from the court falls off with distance; top light and a fill from the court side
      vec2 dc = max(abs(aPos.xz) - vec2(47., 25.), 0.);
      float spill = .15 + .9 * exp(-length(dc) / 22.);
      vec3 L = normalize(vec3(-aPos.x * .75, 40., -aPos.z * .75));
      float crease = mix(.42, 1., smoothstep(.9, 3.1, p.y));   // the body shades itself and the row in front of it shades the legs
      vLight = spill * crease * (.24 + .3 * max(n.y, 0.) + .95 * max(dot(n, L), 0.));
      vHaze = clamp((wp.y - 14.) / 110., 0., .42);
      vec3 seatP = mix(position, posB, who);
      #ifdef COARSE
        vCol = mix(look(seatP, nr, body, pt, seed, who, aCol.rgb, 0.) * vLight * uGain, uHaze, vHaze);
      #else
        vCol = aCol.rgb; vN0 = nr; vPart = pt; vSeed = seed; vWho = who; vBody = body; vP = seatP;
      #endif
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
    }`;
  // COARSE: figures a few dozen pixels tall, coloured by vertex
  const CROWD_FS = `
    #ifdef COARSE
      varying vec3 vCol; void main() { gl_FragColor = vec4(vCol, 1.); }
    #else
      varying vec3 vCol; varying vec3 vN0; varying vec3 vP; varying vec4 vBody; varying float vPart; varying float vSeed; varying float vLight; varying float vHaze; varying float vWho;
      void main() { gl_FragColor = vec4(mix(look(vP, vN0, vBody, vPart, vSeed, vWho, vCol, smoothstep(.05, .015, fwidth(vP.y))) * vLight * uGain, uHaze, vHaze), 1.); }
    #endif`;
  function crowdMaterial(homeCol, defines, at) {   // at: the points the figures turn about, for their pose
    const m = new T3.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uExcite: { value: 0 }, uBall: { value: new T3.Vector2() }, uSeat: { value: new T3.Color(homeCol).lerp(new T3.Color(0x1d2026), .55).multiplyScalar(.55) },
        uHaze: { value: new T3.Color(.05, .058, .075) }, uGain: { value: .86 },
        ...Object.fromEntries([["uShoulder", "shoulder"], ["uElbow", "elbow"], ["uNeck", "neck"], ["uEyes", "eyes"]].map(([u, k]) => [u, { value: [0, 1].map(b => new T3.Vector3(...(at ? at[k][b] : [0, 0, 0]))) }])),
        uCut: { value: new T3.Vector2(crowdOpt ? crowdOpt.waist : 0, crowdOpt ? crowdOpt.ankle : 0) } },
      vertexShader: CROWD_LOOK + CROWD_VS, fragmentShader: CROWD_LOOK + CROWD_FS, defines,
    });
    crowdMats.push(m);
    return m;
  }
  // levels: [[figure, material, fewest pixels tall]] from fine to coarse; render() picks one by how large the section's nearest people are.
  function crowdMesh(levels, list) {
    const n = list.length, aPos = new Float32Array(n * 4), aCol = new Float32Array(n * 4), aVar = new Float32Array(n * 4);
    const bb = new T3.Box3();
    list.forEach((s, i) => {
      aPos.set([s.x, s.y, s.z, s.yaw], i * 4); aCol.set([s.col[0], s.col[1], s.col[2], s.seed], i * 4); aVar.set([s.fan, s.scale, s.flag, 0], i * 4);
      bb.expandByPoint(new T3.Vector3(s.x, s.y, s.z));
    });
    bb.min.subScalar(3); bb.max.addScalar(3); bb.max.y += 6;
    const own = { aPos: new T3.InstancedBufferAttribute(aPos, 4), aCol: new T3.InstancedBufferAttribute(aCol, 4), aVar: new T3.InstancedBufferAttribute(aVar, 4) };
    const steps = levels.map(([base, mat, px]) => {
      const g = new T3.InstancedBufferGeometry(); g.index = base.index;
      for (const src of [base.attributes, own]) for (const k in src) g.setAttribute(k, src[k]);
      g.instanceCount = n; g.boundingBox = bb; g.boundingSphere = bb.getBoundingSphere(new T3.Sphere());
      return { g, mat, px };
    });
    const mesh = new T3.Mesh(steps[0].g, steps[0].mat); mesh.userData.steps = steps; mesh.layers.set(MAIN_ONLY); mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false; crowdMeshes.push(mesh);      // culled by box in render(): much tighter than the sphere for these long sections
    return mesh;
  }

  // Soft light shafts under every other lamp: open cones, brightest at the lamp, fading down and towards their edges.
  let beamMat = null;
  function beams(grp, lamps) {
    const cones = lamps.filter((l, i) => i % 2 === 0).map(([x, z]) => {
      const L = 74, g = new T3.CylinderGeometry(.9, 10.5, L, 18, 1, true).translate(0, -L / 2, 0), tx = -x * .0062, tz = -z * .0072;
      return g.rotateX(-tz).rotateZ(tx).translate(x, LAMP_Y, z);
    });
    beamMat = new T3.ShaderMaterial({ transparent: true, depthWrite: false, blending: T3.AdditiveBlending, side: T3.FrontSide, uniforms: { uGain: { value: .06 } },
      vertexShader: `varying vec2 vU; varying vec3 vN; varying vec3 vV; void main() { vU = uv; vec4 m = modelViewMatrix * vec4(position, 1.); vN = normalMatrix * normal; vV = -m.xyz; gl_Position = projectionMatrix * m; }`,
      fragmentShader: `uniform float uGain; varying vec2 vU; varying vec3 vN; varying vec3 vV; void main() { float f = abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(vec3(1., .95, .86) * uGain * pow(f, 1.8) * pow(clamp(vU.y, 0., 1.), 2.6), 1.); }` });
    const m = new T3.Mesh(AD.mergeGeometries(cones), beamMat); m.renderOrder = 5; m.frustumCulled = false; grp.add(m);
  }
  // Phones held up in the upper deck: points that glint now and then.
  let phoneMat = null;
  function phones(grp, list) {
    const r = hashRng(5150), P = [], S = [];
    for (const q of list) if (q.flag >= 0 && r() < .035) { P.push(q.x + Math.sin(q.yaw) * 1.2, q.y + 3.5, q.z + Math.cos(q.yaw) * 1.2); S.push(r()); }
    const g = new T3.BufferGeometry(); g.setAttribute("position", new T3.Float32BufferAttribute(P, 3)); g.setAttribute("seed", new T3.Float32BufferAttribute(S, 1));
    phoneMat = new T3.ShaderMaterial({ transparent: true, depthWrite: false, blending: T3.AdditiveBlending, uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
      vertexShader: `attribute float seed; uniform float uTime; uniform float uPx; varying float vA; void main() { vec4 m = modelViewMatrix * vec4(position, 1.); float w = fract(seed * 91.7), t = fract(uTime * (.045 + .05 * w) + seed * 7.); vA = w > .82 ? smoothstep(0., .012, t) * smoothstep(.05, .02, t) * 2.6 : .3 + .22 * sin(uTime * (.5 + w) + seed * 40.); gl_Position = projectionMatrix * m; gl_PointSize = max(1.5, uPx * (w > .82 ? 1.5 : .62) / -m.z); }`,
      fragmentShader: `varying float vA; void main() { vec2 q = gl_PointCoord - .5; float d = dot(q, q) * 4.; if (d > 1.) discard; gl_FragColor = vec4(vec3(.84, .92, 1.) * vA * (1. - d), 1.); }` });
    grp.add(new T3.Points(g, phoneMat));
  }

  function buildBowl(homeCol, awayCol) {
    const grp = new T3.Group();
    const P = [], Cc = [];                                     // static unlit geometry: positions, linear colours
    const quad = (a, b, c, d, col, col2) => { const c2 = col2 || col; P.push(...a, ...b, ...c, ...a, ...c, ...d); Cc.push(...col, ...col, ...c2, ...col, ...c2, ...c2); };
    const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    const boxQ = (x0, y0, z0, x1, y1, z1, col, top) => {      // axis-aligned box, optional lighter top
      const t = top || col;
      quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], t); quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], mul(col, .6));
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col); quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], mul(col, .8));
      quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], mul(col, .9)); quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], mul(col, .9));
    };
    const strut = (a, b, w, col) => {   // a square bar from a to b
      const d = new T3.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), u = (Math.abs(d.y) > .9 ? new T3.Vector3(1, 0, 0) : new T3.Vector3(0, 1, 0)).cross(d).normalize(), v = d.clone().cross(u), h = w / 2;
      const at = (p, i, j) => [p[0] + u.x * i * h + v.x * j * h, p[1] + u.y * i * h + v.y * j * h, p[2] + u.z * i * h + v.z * j * h], c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let k = 0; k < 4; k++) { const [i, j] = c[k], [m, n] = c[(k + 1) % 4]; quad(at(a, i, j), at(b, i, j), at(b, m, n), at(a, m, n), mul(col, [.55, .8, 1.15, .8][k])); }
    };
    // a box truss from a to b: four chords, w wide and h deep, with zigzag bracing
    const truss = (a, b, w, h, col, bay = 4) => {
      const len = Math.hypot(b[0] - a[0], b[2] - a[2]), nx = -(b[2] - a[2]) / len * w / 2, nz = (b[0] - a[0]) / len * w / 2, n = Math.max(2, Math.round(len / bay));
      const at = (f, s, t) => [a[0] + (b[0] - a[0]) * f + nx * s, a[1] + t * h, a[2] + (b[2] - a[2]) * f + nz * s];
      for (const s of [-1, 1]) for (const t of [0, 1]) strut(at(0, s, t), at(1, s, t), .32, col);
      for (let k = 0; k < n; k++) { const f = k / n, g = (k + 1) / n, o = k % 2; for (const s of [-1, 1]) strut(at(f, s, o), at(g, s, 1 - o), .17, col); strut(at(f, -1, o), at(f, 1, o), .17, col); }
    };
    const cConcrete = lin(0x25272e), cAisle = lin(0x474b55), cWall = lin(0x1c1f27), cDark = lin(0x0b0c10);
    const cPad = lin(homeCol, .8), cRail = lin(0xaab2bf), cFloor = lin(0x23262e);
    const rr = hashRng(4242);
    const home = new T3.Color(homeCol), away = new T3.Color(awayCol);
    const palette = [];
    const pushCol = (hex, w, fan) => { for (let k = 0; k < w; k++) palette.push([new T3.Color(hex), fan]); };
    const homeDeep = home.clone().multiplyScalar(.55), homeWarm = home.clone().lerp(new T3.Color(0xffb347), .3);
    // clothing: about a quarter in the home colours, a few in the away colour, the rest everyday tones
    pushCol(home, 3, 1); pushCol(homeDeep, 2, 1); pushCol(homeWarm, 2, 1); pushCol(0xe9e4d8, 4, 1); pushCol(away, 1, .12);
    for (const hex of [0x14151a, 0x14151a, 0x1d2027, 0x2b2e36, 0x2b2e36, 0x3d4350, 0x4c5464, 0x6f757f, 0x9a9da3, 0xc9c5ba, 0x1c2b47, 0x25344f, 0x31507c, 0x4d79a8, 0x5a2327, 0x74352c, 0x24432f, 0x3f6a4b, 0x7d6c52, 0xa39379, 0x3b3350, 0x2f5e66, 0x8c6a2f]) pushCol(hex, 1, .8);
    const seats = { lower: [], upper: [], court: [], photo: [] };
    const person = (x, y, z, yaw, opts = {}) => {
      const [c, fan] = palette[Math.floor(rr() * palette.length)], k = .78 + rr() * .4;
      const empty = rr() < (opts.empty ?? .05), standing = !empty && rr() < (opts.stand ?? .012);
      return { x, y, z, yaw, col: [c.r * k, c.g * k, c.b * k], seed: .001 + rr() * .998, fan, scale: .9 + rr() * .19, flag: empty ? -1 : standing ? 1 : 0, ...opts.tag };
    };
    // ---- tiers: treads, risers, aisles, tunnels, seats
    const ledWall = { p: [], uv: [], i: [] }, ledFascia = { p: [], uv: [], i: [] }, suites = { p: [], uv: [], i: [] };
    const ledQuad = (L, a, b, y0, y1, u0, u1) => { const n = L.p.length / 3; L.p.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y1, a[1]); L.uv.push(u0, 0, u1, 0, u1, 1, u0, 1); L.i.push(n, n + 1, n + 2, n, n + 2, n + 3); };
    for (const t of [LB, UB]) {
      const ring = ringOf(t); let run = 0;
      ring.forEach((sec, si) => {
        const straight = sec.len != null;
        for (let k = 0; k < t.rows; k++) {
          const d0 = k * t.dep, d1 = d0 + t.dep, y = t.y0 + k * t.rise, yPrev = k ? y - t.rise : t.yFloor;
          for (const [v0, v1, type] of rowCells(t, si, sec, k)) {
            const arcLen = straight ? v1 - v0 : (v1 - v0) * (t.rad + d0) * Math.PI / 2;
            const nsub = straight ? 1 : Math.max(1, Math.ceil((v1 - v0) * 8));
            for (let j = 0; j < nsub; j++) {
              const a = v0 + (v1 - v0) * j / nsub, b = v0 + (v1 - v0) * (j + 1) / nsub;
              const p00 = ringPt(t, sec, a, d0), p10 = ringPt(t, sec, b, d0), p01 = ringPt(t, sec, a, d1), p11 = ringPt(t, sec, b, d1);
              const sp = spillAt((p00[0] + p11[0]) / 2, (p00[1] + p11[1]) / 2), under = t.lower && k >= t.rows - 2 ? .6 : 1;
              if (type === "tunnel") {
                if (k === 0) {
                  // tunnel: lit floor, dark mouth with a header, stepped side walls
                  const dT = TUNNEL_ROWS * t.dep, yT = t.y0 + (TUNNEL_ROWS - 1) * t.rise;
                  const q0 = ringPt(t, sec, a, dT), q1 = ringPt(t, sec, b, dT), f0 = ringPt(t, sec, a, -2.5), f1 = ringPt(t, sec, b, -2.5);
                  quad([f0[0], .04, f0[1]], [f1[0], .04, f1[1]], [q1[0], .04, q1[1]], [q0[0], .04, q0[1]], mul(cAisle, 1.25), mul(cAisle, .45));
                  quad([q0[0], 0, q0[1]], [q1[0], 0, q1[1]], [q1[0], 8, q1[1]], [q0[0], 8, q0[1]], lin(0x2a2218, .9), cDark);
                  quad([q0[0], 8, q0[1]], [q1[0], 8, q1[1]], [q1[0], yT, q1[1]], [q0[0], yT, q0[1]], mul(cWall, 1.5));
                  const m0 = ringPt(t, sec, a + 1.2, dT - .05), m1 = ringPt(t, sec, b - 1.2, dT - .05);
                  quad([m0[0], 8.35, m0[1]], [m1[0], 8.35, m1[1]], [m1[0], 9.3, m1[1]], [m0[0], 9.3, m0[1]], lin(0xfff2d0, .9));   // lit sign strip
                  for (const v of [a, b]) for (let kk = 0; kk < TUNNEL_ROWS; kk++) {
                    const s0 = ringPt(t, sec, v, kk * t.dep), s1 = ringPt(t, sec, v, (kk + 1) * t.dep), yy = t.y0 + kk * t.rise;
                    quad([s0[0], 0, s0[1]], [s1[0], 0, s1[1]], [s1[0], yy, s1[1]], [s0[0], yy, s0[1]], mul(cWall, 1.9 * spillAt(s0[0], s0[1])));
                    quad([s0[0], yy + .9, s0[1]], [s1[0], yy + .9, s1[1]], [s1[0], yy + 1.05, s1[1]], [s0[0], yy + 1.05, s0[1]], mul(cRail, .5 * sp));
                  }
                }
                continue;
              }
              const cT = mul(type === "aisle" ? cAisle : cConcrete, sp * under);
              quad([p00[0], y, p00[1]], [p10[0], y, p10[1]], [p11[0], y, p11[1]], [p01[0], y, p01[1]], cT);
              if (k === 0) {
                // front wall of the tier: padded in the home colour (lower) or the deck fascia (upper), with a rail
                quad([p00[0], yPrev, p00[1]], [p10[0], yPrev, p10[1]], [p10[0], y, p10[1]], [p00[0], y, p00[1]], t.lower ? mul(cPad, .75 * sp) : mul(cWall, 1.1));
                quad([p00[0], y + 1.0, p00[1]], [p10[0], y + 1.0, p10[1]], [p10[0], y + 1.13, p10[1]], [p00[0], y + 1.13, p00[1]], mul(cRail, .7 * sp));
                const L = t.lower ? ledWall : ledFascia, len = Math.hypot(p10[0] - p00[0], p10[1] - p00[1]);
                const e0 = ringPt(t, sec, a, -.07), e1 = ringPt(t, sec, b, -.07);
                if (t.lower) ledQuad(L, e0, e1, .55, 2.6, run / 60, (run + len) / 60); else ledQuad(L, e0, e1, 30.7, 34.7, run / 90, (run + len) / 90);
                run += len;
              } else quad([p00[0], yPrev, p00[1]], [p10[0], yPrev, p10[1]], [p10[0], y, p10[1]], [p00[0], y, p00[1]], mul(type === "aisle" ? cAisle : cConcrete, 1.25 * sp * under));
            }
            if (type !== "seat") continue;
            const n = Math.floor(arcLen / 1.95); if (n < 1) continue;
            const band = t.lower ? (k < 5 ? 0 : k < 10 ? 1 : 2) : 0;
            for (let j = 0; j < n; j++) {
              const v = v0 + (v1 - v0) * (j + .5) / n, q = ringPt(t, sec, v, d0 + .52 * t.dep);
              if (t.lower && si === 4 && k >= 12 && Math.abs(q[0]) < 9.5) continue;   // no seats under the camera gondola
              const topRow = k / t.rows;
              seats[t.lower ? "lower" : "upper"].push(person(q[0], y, q[1], Math.atan2(-q[2], -q[3]) + (rr() - .5) * .16,
                { empty: t.lower ? .04 + .06 * topRow : .07 + .16 * topRow * topRow, stand: t.lower ? .014 : .006, tag: { group: (si * 2 + (straight && sec.len > 60 && v > sec.len / 2 ? 1 : 0)) * 3 + band } }));
            }
          }
        }
      });
    }
    // ---- between the tiers: back wall of the lower bowl with concourse portals, the soffit of the upper deck
    {
      const ring = ringOf(LB), dB = LB.rows * LB.dep, yTop = LB.y0 + (LB.rows - 1) * LB.rise, uring = ringOf(UB);
      let along = 0;
      ring.forEach((sec, si) => {
        const straight = sec.len != null, cells = rowCells(LB, si, sec, LB.rows - 1);
        for (const [v0, v1, type] of cells) {
          const nsub = straight ? 1 : Math.max(1, Math.ceil((v1 - v0) * 8));
          for (let j = 0; j < nsub; j++) {
            const a = v0 + (v1 - v0) * j / nsub, b = v0 + (v1 - v0) * (j + 1) / nsub;
            const p0 = ringPt(LB, sec, a, dB), p1 = ringPt(LB, sec, b, dB), u0 = ringPt(UB, uring[si], a, 0), u1 = ringPt(UB, uring[si], b, 0);
            const portal = type === "aisle";
            quad([p0[0], yTop, p0[1]], [p1[0], yTop, p1[1]], [p1[0], UB.yFloor, p1[1]], [p0[0], UB.yFloor, p0[1]], portal ? lin(0x4a3a24, .8) : mul(cWall, .7), portal ? lin(0x1a140c) : mul(cWall, .5));
            const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
            if (!portal) { const e0 = ringPt(LB, sec, a, dB - .06), e1 = ringPt(LB, sec, b, dB - .06); ledQuad(suites, e0, e1, yTop + .5, UB.yFloor - .35, along / 48, (along + w) / 48); }
            along += w;
            quad([u0[0], UB.yFloor, u0[1]], [u1[0], UB.yFloor, u1[1]], [p1[0], UB.yFloor, p1[1]], [p0[0], UB.yFloor, p0[1]], mul(cDark, 1.2));
          }
        }
      });
      // back wall of the hall above the upper tier
      const dU = UB.rows * UB.dep, yU = UB.y0 + (UB.rows - 1) * UB.rise;
      uring.forEach(sec => {
        const nsub = sec.len != null ? 1 : 8, len = sec.len != null ? sec.len : 1;
        for (let j = 0; j < nsub; j++) {
          const p0 = ringPt(UB, sec, len * j / nsub, dU), p1 = ringPt(UB, sec, len * (j + 1) / nsub, dU);
          quad([p0[0], yU, p0[1]], [p1[0], yU, p1[1]], [p1[0], ROOF_Y, p1[1]], [p0[0], ROOF_Y, p0[1]], mul(cWall, .55), mul(cDark, .8));
        }
      });
    }
    // ---- hall floor around the hardwood, roof
    const E = UB.hx + UB.rows * UB.dep + 2, Ez = UB.hz + UB.rows * UB.dep + 2;
    quad([-LB.hx - 1, -.04, -LB.hz - 1], [LB.hx + 1, -.04, -LB.hz - 1], [LB.hx + 1, -.04, LB.hz + 1], [-LB.hx - 1, -.04, LB.hz + 1], cFloor);
    quad([-E, ROOF_Y, -Ez], [E, ROOF_Y, -Ez], [E, ROOF_Y, Ez], [-E, ROOF_Y, Ez], mul(cDark, .7));
    const cSteel = lin(0x59616e, .62);
    for (let x = -96; x <= 96; x += 12) quad([x - .5, ROOF_Y - .3, -Ez], [x + .5, ROOF_Y - .3, -Ez], [x + .5, ROOF_Y - .3, Ez], [x - .5, ROOF_Y - .3, Ez], mul(cSteel, .34));
    for (const x of [-72, -36, 36, 72]) truss([x, ROOF_Y - 9, -Ez + 2], [x, ROOF_Y - 9, Ez - 2], 4, 8, mul(cSteel, .75), 9);
    // ---- light rig: trusses with lamp heads over the court, catwalk frame
    const lampP = [], glowP = [];
    const cTruss = lin(0x3c424d, .55);
    for (const sz of [-1, 1]) for (const zr of LAMP_ROWS) {
      const z = sz * zr;
      truss([-52, LAMP_Y + .7, z], [52, LAMP_Y + .7, z], 1.6, 2.2, cSteel, 3.6);
      for (let k = 0; k < LAMP_N; k++) {
        const x = (k - (LAMP_N - 1) / 2) * LAMP_PITCH;
        lampP.push([x, z]); glowP.push(x, LAMP_Y - .3, z);
      }
    }
    for (const sx of [-52, -30, 0, 30, 52]) truss([sx, LAMP_Y + .7, -LAMP_ROWS[1]], [sx, LAMP_Y + .7, LAMP_ROWS[1]], 1.6, 2.2, cSteel, 4);
    for (const sx of [-52, 52]) for (const sz of [-1, 1]) for (const zr of LAMP_ROWS) boxQ(sx - .15, LAMP_Y + 1.8, sz * zr - .15, sx + .15, ROOF_Y, sz * zr + .15, cTruss);
    if (SHOW) beams(grp, lampP);
    {
      const g = new T3.BoxGeometry(2.6, .5, 1.7), parts = lampP.map(([x, z]) => g.clone().translate(x, LAMP_Y + .25, z));
      const lamps = new T3.Mesh(AD.mergeGeometries(parts), new T3.MeshBasicMaterial({ color: new T3.Color(7, 6.7, 6.1) }));
      grp.add(lamps);
      const gg = new T3.BufferGeometry(); gg.setAttribute("position", new T3.Float32BufferAttribute(glowP, 3));
      const glow = new T3.Points(gg, new T3.PointsMaterial({ map: glowTexture(), size: 15, sizeAttenuation: true, transparent: true, opacity: .5, blending: T3.AdditiveBlending, depthWrite: false, color: new T3.Color(1, .96, .88) }));
      grp.add(glow);
    }
    // ---- centre-hung scoreboard: four screens, a ring board under them, hangers
    {
      const y = BOARD_Y, hw = 11, hh = 6.5;
      boxQ(-hw, y - hh - .4, -hw, hw, y + hh + .4, hw, lin(0x101114));
      boxQ(-hw - 1.2, y - hh - 2.6, -hw - 1.2, hw + 1.2, y - hh - .4, hw + 1.2, lin(0x0c0d10));
      const yS = y + hh + 9.5;   // the hangers gather to a small frame above the board, and two cables go on up to the roof
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) strut([sx * 9.6, y + hh + .3, sz * 9.6], [sx * 2.2, yS, sz * 2.2], .09, cSteel);
      for (const sz of [-1, 1]) strut([-2.4, yS, sz * 2.2], [2.4, yS, sz * 2.2], .34, cSteel);
      for (const sx of [-1, 1]) { strut([sx * 2.2, yS, -2.4], [sx * 2.2, yS, 2.4], .34, cSteel); strut([sx * 2.2, yS, 0], [sx * 2.2, ROOF_Y, 0], .16, cSteel); }
      boxQ(-hw - .5, y + hh + .1, -hw - .5, hw + .5, y + hh + .75, hw + .5, lin(0x17191f));                                       // cap
      const cGlow = lin(homeCol, 2.1), e = hw + .52;                                                                           // light lines round the cap and down the corners
      if (SHOW) for (const sd of [-1, 1]) { boxQ(-e, y + hh + .3, sd * e - .04, e, y + hh + .5, sd * e + .04, cGlow); boxQ(sd * e - .04, y + hh + .3, -e, sd * e + .04, y + hh + .5, e, cGlow); }
      if (SHOW) for (const sx of [-1, 1]) for (const sz of [-1, 1]) boxQ(sx * (hw + .05) - .13, y - hh + .1, sz * (hw + .05) - .13, sx * (hw + .05) + .13, y + hh - .1, sz * (hw + .05) + .13, cGlow);
      boardCanvas = document.createElement("canvas"); boardCanvas.width = 512; boardCanvas.height = 300;
      boardTex = new T3.CanvasTexture(boardCanvas); boardTex.colorSpace = T3.SRGBColorSpace; boardTex.anisotropy = 4;
      const scrMat = new T3.MeshBasicMaterial({ map: boardTex, color: new T3.Color(1.5, 1.5, 1.5) });
      boardMat = scrMat;   // HU edit: kept for setBoardCanvas()
      const scr = [];
      for (let k = 0; k < 4; k++) { const ang = k * Math.PI / 2; scr.push(new T3.PlaneGeometry(2 * hw - 1, 2 * hh - .6).rotateY(ang).translate(Math.sin(ang) * (hw + .05), y, Math.cos(ang) * (hw + .05))); }
      grp.add(new T3.Mesh(AD.mergeGeometries(scr), scrMat));
      const ringTex = ledTexture(homeCol, 1024, 64, 1), rw = hw + 1.25, L = { p: [], uv: [], i: [] };
      const cs = [[-rw, rw], [rw, rw], [rw, -rw], [-rw, -rw], [-rw, rw]];
      for (let k = 0; k < 4; k++) ledQuad(L, cs[k], cs[k + 1], y - hh - 2.4, y - hh - .6, k * .5, (k + 1) * .5);
      grp.add(ledMesh(L, ringTex));
    }
    // ---- banners hung over the upper rows (made-up text)
    {
      const tex = bannerTexture(homeCol), bp = [], buv = [], bi = [];
      const hang = (x, z, nx, nz, i) => {
        const w = 5.2, tx = -nz, tz = nx, y1 = 92, y0 = 77, n = bp.length / 3;
        bp.push(x + tx * w, y0, z + tz * w, x - tx * w, y0, z - tz * w, x - tx * w, y1, z - tz * w, x + tx * w, y1, z + tz * w);
        const u0 = (i % 8) / 8, u1 = u0 + 1 / 8; buv.push(u0, 0, u1, 0, u1, 1, u0, 1); bi.push(n, n + 1, n + 2, n, n + 2, n + 3);
        boxQ(x - Math.abs(tx) * w - .1, y1, z - Math.abs(tz) * w - .1, x + Math.abs(tx) * w + .1, y1 + .3, z + Math.abs(tz) * w + .1, cTruss);
      };
      const zB = UB.hz + UB.rows * UB.dep - 10, xB = UB.hx + UB.rows * UB.dep - 10;
      const keep = (side, k) => !bannerKeep || bannerKeep(side, k);   // HU edit: bannerKeep option picks the slots hung
      for (let k = 0; k < 8; k++) { if (keep("far", k)) hang((k - 3.5) * 13, -zB, 0, 1, k); if (keep("near", k)) hang((k - 3.5) * 13, zB, 0, -1, k + 3); }
      for (let k = 0; k < 4; k++) { if (keep("left", k)) hang(-xB, (k - 1.5) * 13, 1, 0, k + 1); if (keep("right", k)) hang(xB, (k - 1.5) * 13, -1, 0, k + 5); }
      const g = new T3.BufferGeometry(); g.setAttribute("position", new T3.Float32BufferAttribute(bp, 3)); g.setAttribute("uv", new T3.Float32BufferAttribute(buv, 2)); g.setIndex(bi);
      grp.add(new T3.Mesh(g, new T3.MeshBasicMaterial({ map: tex, side: T3.DoubleSide, color: new T3.Color(.3, .3, .32) })));
    }
    // ---- camera gondola under the upper deck (the main broadcast position), with two camera heads
    {
      // a platform hung in front of the fascia (z0..z1), a front rail below the lens, two more camera heads beside it
      const [gx, gy] = CAMS.main, z1 = UB.hz, z0 = z1 - 3.4;
      boxQ(gx - 9, gy - 4.6, z0, gx + 9, gy - 4.0, z1, lin(0x17191e), lin(0x2a2d34));
      boxQ(gx - 9, gy - 4.0, z0, gx + 9, gy - 1.7, z0 + .15, lin(0x121318));
      for (const x of [-5.5, 5.5]) { boxQ(gx + x - .25, gy - 4.0, z0 + 1.5, gx + x + .25, gy - .9, z0 + 2.0, lin(0x0d0e11)); boxQ(gx + x - .6, gy - .9, z0 + .6, gx + x + .6, gy + .1, z0 + 2.6, lin(0x15161a)); }
    }
    // ---- scorer's table (three sections), low boards behind the baselines; their faces are also in the floor mirror
    const tableY = 2.45, tz = 32.2;
    const ledFaces = [];
    const board = (len, x, z, rotY, tex, hgt, y0 = 0) => {
      const c = Math.cos(rotY), s = Math.sin(rotY), hl = len / 2, th = .55;
      const face = new T3.Mesh(new T3.PlaneGeometry(len, hgt * .84), new T3.MeshBasicMaterial({ map: tex, color: new T3.Color(1.25, 1.25, 1.25) }));
      face.position.set(x + s * (th + .02), y0 + hgt / 2, z + c * (th + .02)); face.rotation.y = rotY; ledFaces.push(face);
      tex.repeat.set(len / 30, 1);
      // body (axis-aligned boards only)
      if (Math.abs(s) < .5) boxQ(x - hl, y0, z - th, x + hl, y0 + hgt, z + th, lin(0x121318), lin(0x3a3e47)); else boxQ(x - th, y0, z - hl, x + th, y0 + hgt, z + hl, lin(0x121318), lin(0x3a3e47));
    };
    const tNotice = ledTexture(homeCol, 1024, 64, 0);
    board(26, 0, tz, Math.PI, tNotice, tableY);                                     // always the simulation notice
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {                           // monitors on the table (screens face the staff)
      const x = s * (3 + k * 5.6);
      boxQ(x - .9, tableY, tz + .1, x + .9, tableY + 1.0, tz + .22, lin(0x08090b)); quad([x - .8, tableY + .1, tz + .23], [x + .8, tableY + .1, tz + .23], [x + .8, tableY + .92, tz + .23], [x - .8, tableY + .92, tz + .23], lin(0x4a6a9a, .9));
    }
    for (const s of [-1, 1]) {
      const tEnd = ledTexture(homeCol, 1024, 64, s < 0 ? 2 : 1);
      for (const zz of [-13.6, 13.6]) board(19, s * 57.4, zz, s > 0 ? -Math.PI / 2 : Math.PI / 2, tEnd, 2.5);
    }
    // ---- courtside people: far side, behind the benches and the table, behind the baselines; photographers
    const rowOf = (x0, z0, x1, z1, yaw, skip) => {
      const len = Math.hypot(x1 - x0, z1 - z0), n = Math.floor(len / 2.02);
      for (let j = 0; j < n; j++) {
        const f = (j + .5) / n, x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f;
        if (skip && skip(x, z)) continue;
        seats.court.push(person(x, 0, z, yaw + (rr() - .5) * .14, { empty: .03, stand: .004, tag: { group: Math.abs(z0 - z1) < 1 ? (z0 < 0 ? 0 : 1) : (x0 < 0 ? 2 : 3) } }));
      }
    };
    for (const z of [-29.9, -32.5, -35.1]) rowOf(-46, z, 46, z, 0, x => Math.abs(Math.abs(x) - 23) < 2.2);
    rowOf(-46, 35.9, 46, 35.9, Math.PI, x => Math.abs(Math.abs(x) - 23) < 2.2);
    rowOf(-11.5, 34.0, 11.5, 34.0, Math.PI);                                         // table staff
    for (const s of [-1, 1]) for (const x of [59.9, 62.2]) rowOf(s * x, -23, s * x, 23, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    for (const s of [-1, 1]) for (let z = -21; z <= 21; z += 2.35) {
      if (Math.abs(z) < 4.4 || Math.abs(Math.abs(z) - 9) < 1.6) continue;            // the stanchion, and the low baseline camera positions
      const p = person(s * (50.6 + rr() * .5), 0, z + (rr() - .5) * .5, (s > 0 ? -Math.PI / 2 : Math.PI / 2) + (rr() - .5) * .5, { empty: 0, stand: 0 });
      const k = .5 + rr() * .9; p.col = [.05 * k, .052 * k, .06 * k]; seats.photo.push(p);
    }
    // ---- assemble
    const geo = new T3.BufferGeometry();
    geo.setAttribute("position", new T3.Float32BufferAttribute(P, 3)); geo.setAttribute("color", new T3.Float32BufferAttribute(Cc, 3));
    bowlMat = new T3.ShaderMaterial({
      uniforms: { uHaze: { value: new T3.Color(.05, .058, .075) } }, side: T3.DoubleSide,
      vertexShader: `attribute vec3 color; varying vec3 vC; varying float vH; void main() { vC = color; vec4 wp = modelMatrix * vec4(position, 1.); vH = clamp((wp.y - 14.) / 110., 0., .42); gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform vec3 uHaze; varying vec3 vC; varying float vH; void main() { gl_FragColor = vec4(mix(vC, uHaze, vH), 1.); }`,
    });
    grp.add(new T3.Mesh(geo, bowlMat));
    grp.add(ledMesh(ledWall, ledTexture(homeCol, 1024, 64, 2)));
    grp.add(ledMesh(ledFascia, ledTexture(homeCol, 2048, 64, 1), 1.5));
    if (SHOW) grp.add(ledMesh(suites, suiteTexture(), .95));
    const C = crowdOpt || {}, hi = figure(C.hi, 2), mid = figure(C.mid, 1), lo = figure(C.lo, 1);
    const gear = C.photo ? [new T3.BoxGeometry(.5, .38, .3).translate(0, 2.62, .72), new T3.CylinderGeometry(.14, .18, .8, 10).rotateX(Math.PI / 2).translate(0, 2.6, 1.25)] : [], ph = figure(C.photo, 0, gear), phLo = figure(C.photoLo, 0, gear);
    const near = crowdMaterial(homeCol, {}, C.at), far = crowdMaterial(homeCol, { COARSE: 1 }, C.at), still = crowdMaterial(homeCol, { STATIC_POSE: 1 }, C.atFloor), stillFar = crowdMaterial(homeCol, { STATIC_POSE: 1, COARSE: 1 }, C.atFloor);
    const levels = lightCrowd ? [[mid, near, 90], [lo, far, 0]] : [[hi, near, 150], [mid, near, 62], [lo, far, 0]];
    for (const key of ["lower", "upper"]) {
      const groups = new Map();
      for (const s of seats[key]) { if (!groups.has(s.group)) groups.set(s.group, []); groups.get(s.group).push(s); }
      for (const list of groups.values()) grp.add(crowdMesh(key === "lower" ? levels : levels.slice(-2), list));
    }
    if (SHOW && crowdOpt) phones(grp, seats.upper);
    for (let gk = 0; gk < 4; gk++) grp.add(crowdMesh([[hi, near, 110], [mid, near, 62], [lightCrowd ? lo : mid, far, 0]], seats.court.filter(q => q.group === gk)));
    for (const sgn of [-1, 1]) grp.add(crowdMesh([[ph, still, 80], [phLo, stillFar, 0]], seats.photo.filter(q => q.x * sgn > 0)));
    grp.traverse(o => { if (o.isMesh || o.isPoints) o.layers.set(MAIN_ONLY); });
    for (const f of ledFaces) grp.add(f);                    // layer 0: seen by the floor mirror too
    grp.userData.count = { lower: seats.lower.length, upper: seats.upper.length, court: seats.court.length, photo: seats.photo.length };
    return grp;
  }
  function ledMesh(L, tex, gain = 1.15) {
    const g = new T3.BufferGeometry();
    g.setAttribute("position", new T3.Float32BufferAttribute(L.p, 3)); g.setAttribute("uv", new T3.Float32BufferAttribute(L.uv, 2)); g.setIndex(L.i);
    return new T3.Mesh(g, new T3.MeshBasicMaterial({ map: tex, side: T3.DoubleSide, color: new T3.Color(gain, gain, gain) }));
  }

  // ------------------------------------------------------------ displays
  function drawClock(shot, clockStr) {
    const key = shot + "|" + clockStr;
    if (key === clockKey || !clockCanvas) return;
    clockKey = key;
    const g = clockCanvas.getContext("2d");
    g.fillStyle = "#050506"; g.fillRect(0, 0, 208, 128);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = "#ffb432"; g.font = `800 34px ${FONT}`; g.fillText(clockStr, 104, 26);
    g.fillStyle = "#ff3b24"; g.font = `800 78px ${FONT}`; g.fillText(shot, 104, 88);
    clockTex.needsUpdate = true;
  }
  function drawBoard(o) {
    const key = JSON.stringify(o);
    if (key === boardKey || !boardCanvas) return;
    boardKey = key;
    const g = boardCanvas.getContext("2d"), Wd = 512, Hd = 300;
    g.fillStyle = "#040406"; g.fillRect(0, 0, Wd, Hd);
    g.textAlign = "center"; g.textBaseline = "middle";
    if (o.legacy) {
      g.fillStyle = "#f2f2f2"; g.font = `800 76px ${FONT}`; g.fillText(o.legacy[0], 256, 120);
      g.fillStyle = "#ffb27a"; g.font = `700 28px ${FONT}`; g.fillText(o.legacy[1], 256, 236);
    } else {
      [[awayInfo, o.score[1], 112], [homeInfo, o.score[0], 400]].forEach(([tm, pts, x]) => {
        g.fillStyle = css(tm.color); g.fillRect(x - 96, 22, 192, 58);
        const im = R3X.logo(tm.abbr);
        const c = new T3.Color(tm.color), light = .2126 * c.r + .7152 * c.g + .0722 * c.b > .3;
        g.fillStyle = light ? "#111" : "#f4f4f4"; g.font = `800 40px ${FONT}`;
        if (im) { const s = 46 / Math.max(im.width, im.height); g.drawImage(im, x - 84, 51 - im.height * s / 2, im.width * s, im.height * s); g.fillText(tm.abbr, x + 26, 53); }
        else g.fillText(tm.abbr, x, 53);
        g.fillStyle = "#f4f4f4"; g.font = `800 112px ${FONT}`; g.fillText(String(pts), x, 152);
      });
      g.fillStyle = "#ffb432"; g.font = `800 44px ${FONT}`; g.fillText(o.clock, 256, 132);
      g.fillStyle = "#c9ccd3"; g.font = `700 26px ${FONT}`; g.fillText(o.period, 256, 86);
      g.fillStyle = "#c8431c"; g.fillRect(0, 232, Wd, 68);
      g.fillStyle = "#fff"; g.font = `800 30px ${FONT}`; g.fillText("SIMULATION, NOT A REAL GAME", 256, 267);
    }
    boardTex.needsUpdate = true;
  }
  function setBoard(txtTop, txtBottom) { legacyBoard = [txtTop, txtBottom]; }   // kept for callers that only know the text form

  // ------------------------------------------------------------ scene setup
  const POST_VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
  const POST_FS = `
    uniform sampler2D tDiffuse; uniform sampler2D tBloom; uniform sampler2D tBloom2; uniform vec2 uPx; uniform float uExposure; uniform float uBloom;
    #ifdef DOF
      uniform sampler2D tDepth; uniform float uNear; uniform float uFar; uniform float uFocus;
      float linD(vec2 uv) { float z = texture2D(tDepth, uv).x * 2. - 1.; return 2. * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
      float coc(vec2 uv) { return clamp((linD(uv) - uFocus * 1.35) / (uFocus * 5.), 0., 1.); }
    #endif
    varying vec2 vUv;
    vec3 acesFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 color) {
      const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      color *= uExposure / 0.6; color = inM * color; color = acesFit(color); color = outM * color;
      return clamp(color, 0., 1.);
    }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      #ifdef DOF
        // background-only blur, very mild: taps count only where they are themselves out of focus
        float c0 = coc(vUv);
        if (c0 > .01) {
          float w = 1.; vec2 r = uPx * 4.2 * c0;
          for (int i = 0; i < 12; i++) {
            float a = float(i) * 2.39996, rad = sqrt((float(i) + .5) / 12.);
            vec2 uv = vUv + vec2(cos(a), sin(a)) * rad * r;
            float wi = smoothstep(0., .12, coc(uv));
            c += texture2D(tDiffuse, uv).rgb * wi; w += wi;
          }
          c /= w;
        }
      #endif
      c += (texture2D(tBloom, vUv).rgb * .55 + texture2D(tBloom2, vUv).rgb * .45) * uBloom;
      c = aces(c);
      // restrained grade: a slight S-curve, a touch of saturation, a soft vignette
      c = mix(c, c * c * (3. - 2. * c), .16);
      float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, 1.04);
      vec2 q = vUv - .5; c *= 1. - .22 * smoothstep(.25, .95, dot(q, q) * 2.2);
      c = mix(pow(c, vec3(1. / 2.4)) * 1.055 - .055, c * 12.92, vec3(lessThanEqual(c, vec3(.0031308))));
      // fixed 1-level dither against banding in the dark stands (a function of the pixel only)
      c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
      gl_FragColor = vec4(c, 1.);
    }`;
  // Bloom. bright: keep what is brighter than the lit floor, from a 4x4 block of pixels; blur: nine taps one way.
  const BRIGHT_FS = `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
    vec3 tap(vec2 o) { vec3 c = min(texture2D(tSrc, vUv + o * uPx).rgb, vec3(6.)); float l = max(c.r, max(c.g, c.b)); return c * smoothstep(.78, 1.5, l); }
    void main() { gl_FragColor = vec4((tap(vec2(-1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1.))) * .25, 1.); }`;
  const BLUR_FS = `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
    void main() { vec3 c = texture2D(tSrc, vUv).rgb * .227; for (int i = 1; i < 5; i++) { float w = i == 1 ? .1946 : i == 2 ? .1216 : i == 3 ? .0541 : .0162; vec2 o = uDir * float(i) * 1.35; c += (texture2D(tSrc, vUv + o).rgb + texture2D(tSrc, vUv - o).rgb) * w; } gl_FragColor = vec4(c, 1.); }`;
  let bloom = null;
  function makeBloom(w, h) {
    const t = (k) => new T3.WebGLRenderTarget(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)), { type: T3.HalfFloatType, depthBuffer: false });
    const mat = (fs, u) => new T3.ShaderMaterial({ uniforms: { tSrc: { value: null }, ...u }, vertexShader: POST_VS, fragmentShader: fs, depthTest: false, depthWrite: false, toneMapped: false });
    bloom = { a: t(4), b: t(4), c: t(12), d: t(12), bright: mat(BRIGHT_FS, { uPx: { value: new T3.Vector2() } }), blur: mat(BLUR_FS, { uDir: { value: new T3.Vector2() } }) };
    sizeBloom(w, h);
  }
  function sizeBloom(w, h) {
    for (const [k, t] of [[4, bloom.a], [4, bloom.b], [12, bloom.c], [12, bloom.d]]) t.setSize(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)));
    bloom.bright.uniforms.uPx.value.set(1 / w, 1 / h);
  }
  function runBloom() {
    const pass = (m, src, dst) => { m.uniforms.tSrc.value = src.texture; fsq.material = m; renderer.setRenderTarget(dst); fsq.render(renderer); };
    const { a, b, c, d, bright, blur } = bloom, dir = blur.uniforms.uDir.value;
    pass(bright, rt, a);
    dir.set(1 / a.width, 0); pass(blur, a, b); dir.set(0, 1 / a.height); pass(blur, b, a);
    dir.set(1 / c.width, 0); pass(blur, a, c); dir.set(0, 1 / c.height); pass(blur, c, d);
    renderer.setRenderTarget(null);
  }
  function init(opts) {
    const home = opts.home, away = opts.away;
    homeInfo = home; awayInfo = away;
    WORDS = Object.assign({}, WORDS0, opts.words || {});   // HU edit: words option
    BOARD_Y = opts.boardHeight > 0 ? opts.boardHeight : 70;   // HU edit: boardHeight option (default: the original 70 ft)
    bannerKeep = opts.bannerKeep || null;   // HU edit: (side "far"|"near"|"left"|"right", k) -> hang that made-up banner? (default all 24)
    SHOW = !!opts.show;   // the lit house: suites, light beams, phones in the upper deck, bloom, a glossier floor
    crowdOpt = opts.crowd || null;   // the people in the seats (people.js, crowdFigures); null leaves the seats empty
    lightCrowd = !!opts.lightCrowd;   // the finest figures only courtside (phones)
    glCanvas = document.createElement("canvas"); glCanvas.width = opts.w; glCanvas.height = opts.h;
    renderer = new T3.WebGLRenderer({ canvas: glCanvas, antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(1); renderer.setSize(opts.w, opts.h, false);
    renderer.toneMapping = T3.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;   // applied in the final pass (same curve)
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T3.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;   // rendered once per frame (see render), not again for the floor mirror's pass
    scene = new T3.Scene(); scene.background = new T3.Color(0x040508);
    const pmrem = new T3.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new AD.RoomEnvironment(), .04).texture;
    scene.environmentIntensity = .32;
    camera = new T3.PerspectiveCamera(30, opts.w / opts.h, 1, 700);
    camera.layers.enable(MAIN_ONLY);
    // lights (the players' materials are tuned against these): hemisphere fill, one shadowed key from the roof,
    // a court spot, and a low cool rim from the far side that edges the players for the main camera
    scene.add(new T3.HemisphereLight(0xe4ecff, 0x3a2e22, .28));
    const key = new T3.DirectionalLight(0xfff3e2, 1.05);
    key.position.set(8, 90, 22); key.target.position.set(0, 0, 0);
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -58, right: 58, top: 36, bottom: -36, near: 40, far: 140 });
    key.shadow.bias = -.0004; key.shadow.normalBias = .03; key.shadow.radius = 3.5;
    scene.add(key); scene.add(key.target);
    const spot = new T3.SpotLight(0xfff6ea, .75, 0, Math.atan2(60, 95), .5, 0);
    spot.position.set(0, 95, 0); spot.target.position.set(0, 0, 0); scene.add(spot); scene.add(spot.target);
    const rimL = new T3.DirectionalLight(0xdbe6ff, .34);
    rimL.position.set(0, 46, -95); rimL.target.position.set(0, 4, 0); scene.add(rimL); scene.add(rimL.target);
    // floor: hardwood texture; reflections are added in the shader (mirror of players, hoops and boards; analytic
    // lamps and LED fascia; the crowd is not reflected)
    floorCv = floorCanvas(home.color, home.abbr, away.abbr, opts.floorPaint);   // HU edit: floorPaint option
    const ftex = new T3.CanvasTexture(floorCv); ftex.colorSpace = T3.SRGBColorSpace; ftex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    ftex.generateMipmaps = true; ftex.minFilter = T3.LinearMipmapLinearFilter;
    const floorGeo = new T3.PlaneGeometry(FW, FH);
    const mw = Math.round(opts.w * .5), mh = Math.round(opts.h * .5);
    reflPx.set(1 / mw, 1 / mh);   // HU edit
    reflector = new AD.Reflector(floorGeo, { textureWidth: mw, textureHeight: mh, clipBias: .003, multisample: 0 });
    reflector.rotation.x = -Math.PI / 2; reflector.position.y = 0; reflector.renderOrder = -10;
    reflector.material.colorWrite = false; reflector.material.depthWrite = false;
    const mirrorPass = reflector.onBeforeRender, clearCol = new T3.Color();
    reflector.onBeforeRender = function (r, s, c) {            // clear the mirror to alpha 0, so the shader knows where nothing was reflected
      const bg = s.background, a = r.getClearAlpha(); r.getClearColor(clearCol);
      s.background = null; r.setClearColor(0x000000, 0);
      mirrorPass.call(this, r, s, c);
      s.background = bg; r.setClearColor(clearCol, a);
    };
    scene.add(reflector);
    const led = new T3.Color(home.color).lerp(new T3.Color(0xffffff), .45);
    const floorMat = new T3.MeshStandardMaterial({ map: ftex, roughness: .5, metalness: 0, envMapIntensity: 0 });
    floorMat.onBeforeCompile = sh => {
      sh.uniforms.tReflect = { value: reflector.getRenderTarget().texture };
      sh.uniforms.reflMatrix = reflector.material.uniforms.textureMatrix;
      sh.uniforms.uReflPx = { value: reflPx };   // HU edit: shared vector (set below, updated by resize())
      sh.uniforms.uLed = { value: led };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform mat4 reflMatrix; varying vec4 vReflUv; varying vec3 vWPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n vReflUv = reflMatrix * vec4(position, 1.0); vWPos = (modelMatrix * vec4(position, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
          uniform sampler2D tReflect; uniform vec2 uReflPx; uniform vec3 uLed; varying vec4 vReflUv; varying vec3 vWPos;
          float sbox(float x, float h, float b) { return smoothstep(h + b, h - b, abs(x)); }`)
        .replace("#include <opaque_fragment>", `{
          vec3 Vw = normalize(cameraPosition - vWPos);
          vec3 Rw = vec3(-Vw.x, max(Vw.y, .02), -Vw.z);
          float fres = pow(1. - clamp(Vw.y, 0., 1.), 5.);
          float plank = dot(diffuseColor.rgb, vec3(.3333));
          float kR = min(${SHOW ? '.105 + .95 * fres, .5' : '.07 + .8 * fres, .4'}) * (.82 + .9 * (plank - .3));
          // soft mirror image of players, hoops and LED boards (wider vertically, as on a finished floor)
          vec2 ruv = vReflUv.xy / vReflUv.w, rp = uReflPx * mix(1., 2., (1. - Vw.y) * (1. - Vw.y));   // softer toward grazing views
          vec4 m = texture2D(tReflect, ruv) * .2
            + (texture2D(tReflect, ruv + rp * vec2(1.3, .7)) + texture2D(tReflect, ruv + rp * vec2(-1.3, .7))
            + texture2D(tReflect, ruv + rp * vec2(1.3, -.7)) + texture2D(tReflect, ruv + rp * vec2(-1.3, -.7))) * .14
            + (texture2D(tReflect, ruv + rp * vec2(0., 2.6)) + texture2D(tReflect, ruv + rp * vec2(0., -2.6))) * .12;
          // lamp heads on the roof trusses
          float ty = ${LAMP_Y.toFixed(1)} / Rw.y; vec2 lp = vWPos.xz + Rw.xz * ty;
          float bl = .5 + .012 * ty;
          float lamps = (sbox(abs(lp.y) - ${LAMP_ROWS[0].toFixed(1)}, .85, bl) + sbox(abs(lp.y) - ${LAMP_ROWS[1].toFixed(1)}, .85, bl))
            * sbox(fract(lp.x / ${LAMP_PITCH.toFixed(1)} + .5) * ${LAMP_PITCH.toFixed(1)} - ${(LAMP_PITCH / 2).toFixed(1)}, 1.3, bl) * step(abs(lp.x), ${(LAMP_PITCH * LAMP_N / 2).toFixed(1)});
          // the upper-deck fascia: LED ribbon and a row of downlights under it; a faint glow from the lit lower bowl
          vec2 tw = (vec2(${UB.hx.toFixed(1)}, ${UB.hz.toFixed(1)}) - sign(Rw.xz) * vWPos.xz) / (abs(Rw.xz) + 1e-4);
          float t = min(tw.x, tw.y), yh = Rw.y * t, bw = .7 + .022 * t;
          vec2 hit = vWPos.xz + Rw.xz * t; float along = tw.x < tw.y ? hit.y : hit.x;
          float ribbon = sbox(yh - 32.7, 2., bw * 1.8);
          float spots = sbox(yh - 29.2, .5, bw * 2.4) * sbox(fract(along / 11. + .5) * 11. - 5.5, .8, bw);
          float bowl = exp(-yh * yh / 500.) * .012;
          vec3 env = vec3(1., .96, .9) * (lamps * 3.2 + spots * 2.4 + bowl) + uLed * ribbon * .5;
          outgoingLight += (m.rgb + env * (1. - m.a)) * kR;
        }
        #include <opaque_fragment>`);
    };
    const floor = new T3.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.layers.set(MAIN_ONLY);
    scene.add(floor);
    // displays
    clockCanvas = document.createElement("canvas"); clockCanvas.width = 208; clockCanvas.height = 128;
    clockTex = new T3.CanvasTexture(clockCanvas); clockTex.colorSpace = T3.SRGBColorSpace;
    drawClock("24", "12:00");
    scene.add(buildHoop(false, home.color)); scene.add(buildHoop(true, home.color));
    const bowl = buildBowl(home.color, away.color);
    scene.add(bowl);
    drawBoard({ score: [0, 0], clock: "12:00", period: "Q1" });
    // output: one MSAA target, then a single pass with tone mapping, a mild grade and sRGB
    // (depth is resolved only on frames that use depth of field)
    rt = new T3.WebGLRenderTarget(opts.w, opts.h, { type: T3.HalfFloatType, samples: 4, depthTexture: new T3.DepthTexture(opts.w, opts.h) });
    rt.resolveDepthBuffer = false;
    makeBloom(opts.w, opts.h);
    const mk = dof => new T3.ShaderMaterial({ uniforms: { tDiffuse: { value: rt.texture }, tBloom: { value: bloom.a.texture }, tBloom2: { value: bloom.d.texture }, uBloom: { value: SHOW ? .5 : 0 }, tDepth: { value: rt.depthTexture }, uPx: { value: new T3.Vector2(1 / opts.w, 1 / opts.h) },
      uExposure: { value: 1.0 }, uNear: { value: 1 }, uFar: { value: 700 }, uFocus: { value: 10 } }, vertexShader: POST_VS, fragmentShader: POST_FS, defines: dof ? { DOF: 1 } : {}, depthTest: false, depthWrite: false, toneMapped: false });
    post = mk(false); postDof = mk(true);
    fsq = new AD.FullScreenQuad(post);
    return { renderer, scene, camera, glCanvas, crowd: bowl.userData.count };
  }

  // per-frame state. live (optional): { st, q, gt, shot, score, T } for the clocks, scoreboard, rim flex and crowd
  function frame(T, excite, live) {
    for (let i = 0; i < ledTex.length; i++) ledTex[i].offset.x = (T * (.018 + .004 * (i % 3))) % 1;
    let ball = null, cheer = excite || 0;
    if (live && live.st) {
      const st = live.st; ball = st.ball;
      // crowd reaction, with an eased onset so nobody pops out of a seat (st.excite is not used: it jumps at the event,
      // and it credits blocks and steals to the team that lost the ball)
      const segs = typeof TL !== "undefined" && TL && TL.segs ? [TL.segs[st.n - 2], TL.segs[st.n - 1], st.seg] : [st.seg];
      const dunk = { false: null, true: null };
      cheer = 0;
      for (const sg of segs) if (sg && sg.m) for (const e of sg.m.events) {
        const dt = T - (sg.start + e.t); if (dt < 0) continue;
        // home scores and home stops lift the building; the visitors' only draw a murmur (below the stand-up threshold)
        const stop = e.kind === "block" || e.kind === "steal", homeDid = stop ? sg.off === 1 : sg.off === 0;
        const w = (e.kind === "dunk" || e.kind === "three" ? 1 : stop ? .8 : e.kind === "made" ? .55 : 0) * (homeDid ? 1 : .1);
        cheer = Math.max(cheer, w * sstep(0, .4, dt) * Math.exp(-dt / 1.7));
        if (e.kind === "dunk") dunk[!!sg.m.right] = dt;
      }
      // rim flex after a dunk: the ring dips at the hinge and rings out
      for (const h of hoops) {
        const dt = dunk[h.right];
        const a = dt != null && dt < 2 ? -.13 * sstep(0, .07, dt) * Math.exp(-dt * 5.5) * Math.cos(dt * 21) : 0;
        h.rimGrp.rotation.z = h.d * a;
      }
      if (live.q != null) {
        const rem = Math.max(0, periodEnd(live.q) - live.gt), m = Math.floor(rem / 60), s = rem - m * 60;
        const clk = rem < 60 ? rem.toFixed(1) : m + ":" + String(Math.floor(s)).padStart(2, "0");
        const sh = live.shot && !live.shot.off ? String(Math.ceil(live.shot.v - 1e-6)) : "";
        drawClock(sh, clk);
        const over = rem <= .05;
        for (const h of hoops) h.lightMat.color.setRGB(over ? 2.4 : .1, over ? .05 : .02, over ? .03 : .02);
        if (live.score) drawBoard({ score: live.score, clock: clk, period: typeof qName === "function" ? qName(live.q) : "Q" + live.q });
      }
    } else if (legacyBoard) drawBoard({ legacy: legacyBoard });
    if (live && live.look) ball = { x: live.look[0] + 47, y: live.look[2] + 25 };   // without a game: what the crowd watches, in world feet
    if (phoneMat) { phoneMat.uniforms.uTime.value = T; phoneMat.uniforms.uPx.value = rt.height / Math.tan(camera.fov * Math.PI / 360) / 2; }
    for (const m of crowdMats) {
      m.uniforms.uTime.value = T; m.uniforms.uExcite.value = cheer;
      if (ball) m.uniforms.uBall.value.set(ball.x - 47, ball.y - 25);
    }
  }
  // depth of field for close-ups: focus distance in feet, 0 = off
  function setDof(focus) { dofFocus = focus > 0 ? focus : 0; }
  // HU edit: hooks for the home page. resize: new drawing-buffer size in device pixels (the pixel ratio stays 1,
  // so the caller folds devicePixelRatio into w and h). setBoardCanvas: the four scoreboard screens show this
  // canvas from now on (the built-in score display stops drawing); returns the texture, whose needsUpdate the
  // caller sets after each redraw.
  function resize(w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    renderer.setSize(w, h, false);
    rt.setSize(w, h); sizeBloom(w, h);
    const mw = Math.max(1, Math.round(w * .5)), mh = Math.max(1, Math.round(h * .5));
    reflector.getRenderTarget().setSize(mw, mh); reflPx.set(1 / mw, 1 / mh);
    post.uniforms.uPx.value.set(1 / w, 1 / h); postDof.uniforms.uPx.value.set(1 / w, 1 / h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function setBoardCanvas(cv) {
    const t = new T3.CanvasTexture(cv); t.colorSpace = T3.SRGBColorSpace; t.anisotropy = 4;
    if (boardTex) boardTex.dispose();
    boardTex = t; boardCanvas = null; boardMat.map = t; boardMat.needsUpdate = true;
    return t;
  }
  const nearest = new T3.Vector3();
  // How many pixels of the drawing buffer a foot covers at a point (at least 4 ft away).
  function pixelsPerFoot(p) { return rt.height / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(4, camera.position.distanceTo(p))); }
  function render() {
    renderer.shadowMap.needsUpdate = true;
    const dof = dofFocus > 0;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const m of crowdMeshes) {
      const box = m.geometry.boundingBox, steps = m.userData.steps; if (!(m.visible = steps[0].mat.visible && frustum.intersectsBox(box))) continue;   // a page that hides the first material hides the section
      const px = pixelsPerFoot(box.clampPoint(camera.position, nearest)) * 4, s = steps.find(q => px >= q.px); m.geometry = s.g; m.material = s.mat;   // seated people are 4 ft tall
    }
    rt.resolveDepthBuffer = dof;
    renderer.setRenderTarget(rt); renderer.render(scene, camera); renderer.setRenderTarget(null);
    if (SHOW) runBloom();
    fsq.material = dof ? postDof : post;
    if (dof) { postDof.uniforms.uNear.value = camera.near; postDof.uniforms.uFar.value = camera.far; postDof.uniforms.uFocus.value = dofFocus; }
    fsq.render(renderer);
  }
  // team benches: a row of padded chairs along the near sideline under each seat (pelvis offset from a seated rig)
  function addBenches(seats, sp) {
    const n = seats.flat().length;
    const seatGeo = AD.mergeGeometries([new T3.BoxGeometry(1.75, .3, 1.6), new T3.BoxGeometry(1.75, 1.9, .26).translate(0, .98, .85)]);
    const legGeo = new T3.BoxGeometry(1.5, 1, 1.3);
    const chairs = new T3.InstancedMesh(seatGeo, new T3.MeshStandardMaterial({ color: 0xffffff, roughness: .7 }), n);
    const legs = new T3.InstancedMesh(legGeo, new T3.MeshStandardMaterial({ color: 0x24262b, roughness: .5, metalness: .4 }), n);
    const m4 = new T3.Matrix4(), seatH = Math.max(.9, sp.y - .45), col = new T3.Color();
    let i = 0;
    seats.forEach((list, side) => list.forEach(([x, y]) => {
      m4.makeTranslation(x - 47 + sp.dx, seatH - .12, y - 25 + sp.dz + .1); chairs.setMatrixAt(i, m4);
      col.set(homeInfo.color).lerp(new T3.Color(0x16171b), side === 0 ? .4 : .55); chairs.setColorAt(i, col);   // the arena's own chairs: home colour on both benches
      m4.makeScale(1, (seatH - .25), 1).setPosition(x - 47 + sp.dx, (seatH - .25) / 2, y - 25 + sp.dz + .1); legs.setMatrixAt(i, m4);
      i++;
    }));
    chairs.castShadow = legs.castShadow = false; chairs.receiveShadow = true; chairs.layers.set(MAIN_ONLY); legs.layers.set(MAIN_ONLY);
    scene.add(chairs); scene.add(legs);
  }

  return { init, render, frame, updateNets, setBoard, setDof, W3, addBenches, probeFloor, COURT, CAMS, resize, setBoardCanvas, pixelsPerFoot,   // HU edit: resize, setBoardCanvas
    get camera() { return camera; }, get scene() { return scene; }, get renderer() { return renderer; }, get canvas() { return glCanvas; } };
})();
