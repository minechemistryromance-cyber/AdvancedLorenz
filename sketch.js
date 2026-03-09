// =====================================================
// CHAOS FIELD v3 — Lorenz Attractor as Art Object
// Sandra Chang — Creative Technologist
//
// Design intent:
//   — Monochromatic palette: deep black, bone white, pale gold
//   — True perspective projection: depth reads as 3D volume
//   — Particles pulled gravitationally, never escape frame
//   — Single large attractor with depth-sorted rendering
//   — Curl noise flows particles around the attractor shell
//   — RK4 integration, spatial hash, microphone reactive
// =====================================================

// ── PALETTE ──────────────────────────────────────────
// Everything is near-white on near-black.
// Depth (z) shifts particles from silver → warm gold.
// Speed adds a faint luminance bloom. Nothing is colorful.
var DEEP_BLACK  = [6, 6, 8];       // background
var TRAIL_HUE   = 38;              // pale gold for attractor trail
var PART_HUE_LO = 45;              // warm white
var PART_HUE_HI = 38;              // gold at depth

// ── LORENZ PARAMETERS ────────────────────────────────
var SIGMA = 10;
var RHO   = 28;
var BETA  = 8 / 3;

// ── SCALE — keeps attractor centred and fully on screen ──
// Lorenz x/y range ≈ ±20, z ≈ 0–50
// We fit that into ~40% of the smaller screen dimension
var BASE_SCALE; // set in setup()

var PARTICLE_COUNT = 1400;
var TRAIL_MAX      = 3000;
var GRID_SIZE      = 45;

// ── STATE ────────────────────────────────────────────
var attractor  = { points: [], screenPts: [] };
var particles  = [];
var spatialHash = {};

// Rotation — slow, continuous, multi-axis
var rotX = 0.4;   // start at slight angle so depth is visible immediately
var rotY = 0.0;
var rotZ = 0.0;

// Audio
var audioCtx, analyser, micStream;
var fftData    = new Uint8Array(128);
var audioReady = false;
var bassEnergy = 0;
var midEnergy  = 0;
var highEnergy = 0;

// ── SETUP ─────────────────────────────────────────────
function setup() {
  createCanvas(windowWidth, windowHeight);
  colorMode(HSB, 360, 100, 100, 100);
  background(DEEP_BLACK[0], DEEP_BLACK[1], DEEP_BLACK[2]);

  // Scale so the attractor fills ~38% of the shorter edge
  BASE_SCALE = min(width, height) * 0.018;

  // Seed attractor slightly off origin
  attractor.points = [{ x: 0.1, y: 0, z: 25 }];

  for (var i = 0; i < PARTICLE_COUNT; i++) {
    particles.push(new Particle());
  }

  initAudio();
}

// ── DRAW ──────────────────────────────────────────────
function draw() {
  // Very slow fade — long luminous memory trails
  colorMode(RGB);
  fill(DEEP_BLACK[0], DEEP_BLACK[1], DEEP_BLACK[2], 18);
  noStroke();
  rect(0, 0, width, height);
  colorMode(HSB, 360, 100, 100, 100);

  // Read mic
  if (audioReady) {
    analyser.getByteFrequencyData(fftData);
    bassEnergy = rmsRange(fftData, 0,  8)  / 255;
    midEnergy  = rmsRange(fftData, 8,  48) / 255;
    highEnergy = rmsRange(fftData, 48, 96) / 255;
  }

  // Rotate slowly on all axes — reveals true 3D volume
  rotX += 0.0006 + bassEnergy * 0.002;
  rotY += 0.0009 + midEnergy  * 0.001;
  rotZ += 0.0002;

  // Grow attractor trail via RK4
  stepAttractorRK4();

  // Recompute screen projections
  attractor.screenPts = [];
  for (var i = 0; i < attractor.points.length; i++) {
    var p = attractor.points[i];
    attractor.screenPts.push(project3D(p.x, p.y, p.z));
  }

  // Rebuild spatial hash
  buildSpatialHash();

  // Particles
  for (var j = 0; j < particles.length; j++) {
    particles[j].followCurlField();
    particles[j].update();
    particles[j].display();
  }

  // Draw attractor on top — luminous spine
  drawAttractor();
}

// ── RK4 LORENZ ────────────────────────────────────────
function lorenzDeriv(x, y, z) {
  var rhoLive = RHO + bassEnergy * 12;
  return {
    dx: SIGMA * (y - x),
    dy: x * (rhoLive - z) - y,
    dz: x * y - BETA * z
  };
}

function stepAttractorRK4() {
  var dt   = 0.007;
  var prev = attractor.points[attractor.points.length - 1];
  var x = prev.x, y = prev.y, z = prev.z;

  var k1 = lorenzDeriv(x, y, z);
  var k2 = lorenzDeriv(x + k1.dx*dt/2, y + k1.dy*dt/2, z + k1.dz*dt/2);
  var k3 = lorenzDeriv(x + k2.dx*dt/2, y + k2.dy*dt/2, z + k2.dz*dt/2);
  var k4 = lorenzDeriv(x + k3.dx*dt,   y + k3.dy*dt,   z + k3.dz*dt);

  var next = {
    x: x + (dt/6) * (k1.dx + 2*k2.dx + 2*k3.dx + k4.dx),
    y: y + (dt/6) * (k1.dy + 2*k2.dy + 2*k3.dy + k4.dy),
    z: z + (dt/6) * (k1.dz + 2*k2.dz + 2*k3.dz + k4.dz)
  };

  attractor.points.push(next);
  if (attractor.points.length > TRAIL_MAX) attractor.points.shift();
}

// ── 3D → 2D PERSPECTIVE PROJECTION ───────────────────
// Full 3-axis rotation matrix then perspective divide.
// This gives genuine depth — far points appear smaller.
function project3D(x, y, z) {
  // Lorenz is centred around z≈25 — shift to origin first
  var cx = 0, cy = 0, cz = 25;
  var px = x - cx, py = y - cy, pz = z - cz;

  // Rotate X
  var cosX = cos(rotX), sinX = sin(rotX);
  var py1  =  py * cosX - pz * sinX;
  var pz1  =  py * sinX + pz * cosX;

  // Rotate Y
  var cosY = cos(rotY), sinY = sin(rotY);
  var px2  =  px * cosY + pz1 * sinY;
  var pz2  = -px * sinY + pz1 * cosY;

  // Rotate Z
  var cosZ = cos(rotZ), sinZ = sin(rotZ);
  var px3  = px2 * cosZ - py1 * sinZ;
  var py3  = px2 * sinZ + py1 * cosZ;

  // Perspective divide — viewer 600 units away
  var fov  = 600;
  var denom = fov + pz2;
  if (denom < 10) denom = 10; // prevent division near zero

  var scale = (BASE_SCALE * fov) / denom;

  return {
    sx:    px3 * scale,
    sy:    py3 * scale,
    depth: pz2      // used for depth-sorted brightness
  };
}

// ── DRAW ATTRACTOR ────────────────────────────────────
// Depth (pz2) shifts brightness: closer = brighter
// Newer points = more opaque (head of trail glows)
function drawAttractor() {
  push();
  translate(width / 2, height / 2);
  noFill();

  // Draw as individual line segments so each can be styled
  for (var i = 1; i < attractor.screenPts.length; i++) {
    var a = attractor.screenPts[i - 1];
    var b = attractor.screenPts[i];
    var prog  = i / attractor.screenPts.length;

    // Depth-based brightness: near = 95, far = 30
    var depthNorm = map(b.depth, -25, 25, 0, 1);
    var bri   = map(depthNorm, 0, 1, 30, 95);
    var alpha = map(prog, 0, 1, 0, 55) * (0.6 + highEnergy * 0.4);
    var sat   = map(depthNorm, 0, 1, 8, 30); // near-white to pale gold

    stroke(TRAIL_HUE, sat, bri, alpha);
    strokeWeight(map(depthNorm, 0, 1, 0.4, 1.2));
    line(a.sx, a.sy, b.sx, b.sy);
  }
  pop();
}

// ── CURL NOISE FLOW FIELD ─────────────────────────────
function curlNoise(x, y, t) {
  var eps = 0.001;
  var s   = 0.0012;
  var dNdy = (noise(x*s, (y+eps)*s, t) - noise(x*s, (y-eps)*s, t)) / (2*eps);
  var dNdx = (noise((x+eps)*s, y*s, t) - noise((x-eps)*s, y*s, t)) / (2*eps);
  return createVector(dNdy, -dNdx);
}

// ── SPATIAL HASH ──────────────────────────────────────
function hashKey(x, y) {
  return floor(x / GRID_SIZE) + ',' + floor(y / GRID_SIZE);
}

function buildSpatialHash() {
  spatialHash = {};
  for (var i = 0; i < particles.length; i++) {
    var p   = particles[i];
    var key = hashKey(p.pos.x, p.pos.y);
    if (!spatialHash[key]) spatialHash[key] = [];
    spatialHash[key].push(p);
  }
}

// ── PARTICLE CLASS ────────────────────────────────────
function Particle() {
  this.dna = random(1);
  this.pos = createVector(0, 0);
  this.vel = createVector(0, 0);
  this.acc = createVector(0, 0);
  this.life = 0;
  this.age  = 0;
  this.reset();
}

Particle.prototype.reset = function() {
  // Spawn near a random point on the attractor trail
  var cx = width / 2, cy = height / 2;
  if (attractor.screenPts.length > 10) {
    var pt = attractor.screenPts[floor(random(attractor.screenPts.length))];
    this.pos.set(
      cx + pt.sx + random(-60, 60),
      cy + pt.sy + random(-60, 60)
    );
  } else {
    this.pos.set(random(width * 0.2, width * 0.8), random(height * 0.2, height * 0.8));
  }
  this.vel.set(p5.Vector.random2D().mult(random(0.05, 0.4)));
  this.acc.set(0, 0);
  this.life = random(120, 700);
  this.age  = 0;
};

Particle.prototype.followCurlField = function() {
  var t    = frameCount * 0.0015;
  var flow = curlNoise(this.pos.x, this.pos.y, t);
  flow.mult(1.4 + midEnergy * 2.0);

  // Gravitational pull toward nearest attractor screen point
  var cx   = width / 2, cy = height / 2;
  var best = null, bestD = Infinity;
  // Sample every 8th point for performance
  for (var i = 0; i < attractor.screenPts.length; i += 8) {
    var pt  = attractor.screenPts[i];
    var sx  = cx + pt.sx, sy = cy + pt.sy;
    var d   = dist(this.pos.x, this.pos.y, sx, sy);
    if (d < bestD) { bestD = d; best = { x: sx, y: sy }; }
  }
  if (best) {
    var pull = createVector(best.x - this.pos.x, best.y - this.pos.y);
    var pd   = pull.mag();
    if (pd > 5 && pd < 300) {
      pull.normalize().mult(map(pd, 5, 300, 0.9, 0.02));
      flow.add(pull);
    }
  }

  // Soft boundary force — pushes particles back inward before they escape
  var margin = 120;
  var bx = 0, by = 0;
  if (this.pos.x < margin)         bx =  map(this.pos.x, 0, margin, 2.5, 0);
  if (this.pos.x > width - margin) bx = -map(this.pos.x, width-margin, width, 0, 2.5);
  if (this.pos.y < margin)         by =  map(this.pos.y, 0, margin, 2.5, 0);
  if (this.pos.y > height - margin)by = -map(this.pos.y, height-margin, height, 0, 2.5);
  flow.add(createVector(bx, by));

  // Mouse — attract, not repel; presence draws the field toward you
  var md = dist(this.pos.x, this.pos.y, mouseX, mouseY);
  if (md < 200 && md > 1) {
    var attract = createVector(mouseX - this.pos.x, mouseY - this.pos.y);
    attract.normalize().mult(map(md, 0, 200, 0.8, 0) * (1 + bassEnergy));
    flow.add(attract);
  }

  this.acc.add(flow);
  this.vel.add(this.acc);
  this.vel.limit(2.2 + highEnergy);
  this.acc.mult(0);
};

Particle.prototype.update = function() {
  this.pos.add(this.vel);
  this.life--;
  this.age++;
  // Hard clamp — particle can never leave canvas
  this.pos.x = constrain(this.pos.x, 0, width);
  this.pos.y = constrain(this.pos.y, 0, height);
  if (this.life < 0) this.reset();
};

Particle.prototype.display = function() {
  var speed     = this.vel.mag();
  var lifeRatio = this.age / (this.age + this.life + 0.001);

  // Depth approximation from particle position relative to canvas centre
  // Particles far from the attractor are "further away" → cooler, dimmer
  var cx = width / 2, cy = height / 2;
  var proximity = 1 - constrain(dist(this.pos.x, this.pos.y, cx, cy) / 400, 0, 1);

  // Hue: near-white (sat≈5) to pale gold (sat≈25) based on DNA + depth
  var hue   = PART_HUE_LO + this.dna * (PART_HUE_HI - PART_HUE_LO);
  var sat   = 5 + this.dna * 20 * proximity;
  var bri   = map(speed, 0, 2.2, 15, 90) * (0.5 + proximity * 0.5);
  var alpha = map(lifeRatio, 0, 1, 70, 0) * (0.4 + speed * 0.3);

  stroke(hue, sat, bri, alpha);
  strokeWeight(0.6 + speed * 0.35 + proximity * 0.3);
  point(this.pos.x, this.pos.y);
};

// ── AUDIO ─────────────────────────────────────────────
function initAudio() {
  try {
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    fftData  = new Uint8Array(analyser.frequencyBinCount);
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then(function(stream) {
        micStream = stream;
        var src = audioCtx.createMediaStreamSource(stream);
        src.connect(analyser);
        audioReady = true;
      })
      .catch(function() { audioReady = false; });
  } catch(e) { audioReady = false; }
}

function rmsRange(data, lo, hi) {
  var sum = 0;
  for (var i = lo; i < hi; i++) sum += data[i] * data[i];
  return sqrt(sum / (hi - lo));
}

// ── UTILS ─────────────────────────────────────────────
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  BASE_SCALE = min(width, height) * 0.018;
  background(DEEP_BLACK[0], DEEP_BLACK[1], DEEP_BLACK[2]);
}

function mousePressed() {
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}