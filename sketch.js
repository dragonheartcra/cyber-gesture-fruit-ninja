/**
 * 🥷 赛博隔空切水果：p5.js + p5.sound + MediaPipe Hands (手机秒开无阻塞版)
 *
 * 核心保障：
 * 1. 依赖通过 CDN 引入：p5.js / p5.sound（cdnjs）+ MediaPipe Hands 及模型（jsDelivr），仓库只保留纯 HTML/CSS/JS 三个文件。
 * 2. 移除了会阻塞手机 WebGL 的 await hands.initialize() 与死锁的 onloadedmetadata，摄像头打开后立即进入游戏界面，AI 模型在后台自动流式预热。
 * 3. 精准计算手机竖屏 object-fit: cover 裁剪偏移，手指画面与刀尖光点 100% 重合。
 * 4. ☝️单指、✌️双指、🖐️五指手刀、👌捏合 全部自带刀光可切水果，并带 3 帧防抖稳定器。
 */

const isMobileDevice =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
  window.innerWidth < 768;

let gameState = 'boot'; // boot | loading | menu | playing | gameover
let gameMode = 'classic'; // classic | zen

let score = 0;
let missed = 0;
const MAX_MISSED = 10;
let zenTimeLeft = 90;
let lastSecondMillis = 0;

let combo = 0;
let comboTimer = 0;
let spawnTimer = 0;

// 实体池
let fruits = [];
let particles = [];
let shockwaves = [];
let scoreFloats = [];
let slashTrail = [];
let snowFlakes = [];

// 手势与骨骼追踪状态
let cameraActive = false;
let aiModelReady = false;
let aiErrorMsg = '';
let handsInstance = null;
let aiRetriedCpu = false;
let handVisible = false;
let handLandmarks = null;
let currentGesture = 'single'; // single | double | palm | pinch | fist
let gestureCandidate = 'single';
let gestureConfirmFrames = 0;

let cursorX = -1,
  cursorY = -1;
let prevCursorX = -1,
  prevCursorY = -1;
let palmCenterX = -1,
  palmCenterY = -1;
let handSpeed = 0;

// 技能与能量状态
let freezeEnergy = 100;
let isFreezing = false;
let isMagnetActive = false;
let isShieldActive = false;

// 麦克风声控状态 (p5.AudioIn)
let mic = null;
let micReady = false;
let micLevel = 0;
const ROAR_THRESHOLD = 0.16;
let roarCooldown = 0;
const ROAR_MAX_CD = 540; // 约 9 秒冷却

let menuButtons = [];
let gameOverButtons = [];

// ─── 水果种类配置 ─────────────────────────────────────────
const FRUIT_TYPES = [
  { emoji: '🍉', name: '西瓜', color: '#ff3b5c', rind: '#2ecc71', juice: '#ff1e42', pts: 2, freq: 523.25 },
  { emoji: '🍎', name: '红富士', color: '#ff4444', rind: '#ff8888', juice: '#cc0000', pts: 1, freq: 587.33 },
  { emoji: '🍊', name: '甜橙', color: '#ff8c00', rind: '#ffc04d', juice: '#ff6600', pts: 1, freq: 659.25 },
  { emoji: '🍋', name: '柠檬', color: '#ffe600', rind: '#fff580', juice: '#ffd000', pts: 2, freq: 698.46 },
  { emoji: '🍇', name: '紫葡萄', color: '#9b59b6', rind: '#c39bd3', juice: '#8e44ad', pts: 2, freq: 783.99 },
  { emoji: '🍓', name: '草莓', color: '#ff2255', rind: '#ff7799', juice: '#d80032', pts: 3, freq: 880.00 },
  { emoji: '🍍', name: '凤梨', color: '#f1c40f', rind: '#f9e79f', juice: '#d4ac0d', pts: 3, freq: 987.77 },
  { emoji: '🥝', name: '奇异果', color: '#2ecc71', rind: '#a9dfbf', juice: '#27ae60', pts: 2, freq: 1046.50 },
  { emoji: '🍑', name: '水蜜桃', color: '#ff9ff3', rind: '#feca57', juice: '#f368e0', pts: 3, freq: 1174.66 },
  { emoji: '🌟', name: '黄金圣果', color: '#ffd700', rind: '#ffffff', juice: '#ffae00', pts: 5, freq: 1318.51, isGolden: true }
];

// ─── p5.sound 实时合成音效引擎 ──────────────────────────────
class SoundEngine {
  constructor() {
    this.initialized = false;
    this.whooshCooldown = 0;
    this.magnetHumCooldown = 0;
  }

  init() {
    if (this.initialized) return;
    try {
      userStartAudio();
      if (typeof getAudioContext === 'function' && getAudioContext().state !== 'running') {
        getAudioContext().resume();
      }
    } catch (e) {
      console.warn('AudioContext 启动提示:', e);
    }

    try {
      this.noise = new p5.Noise('white');
      this.noiseFilter = new p5.BandPass();
      this.noise.disconnect();
      this.noise.connect(this.noiseFilter);
      this.noiseEnv = new p5.Envelope();
      this.noiseEnv.setADSR(0.005, 0.08, 0.0, 0.06);
      this.noiseEnv.setRange(0.35, 0);
      this.noise.start();
      this.noise.amp(0);

      this.oscPool = [];
      for (let i = 0; i < 6; i++) {
        let osc = new p5.Oscillator('triangle');
        let env = new p5.Envelope();
        env.setADSR(0.004, 0.12, 0.05, 0.15);
        env.setRange(0.4, 0);
        osc.start();
        osc.amp(0);
        this.oscPool.push({ osc, env });
      }
      this.oscIndex = 0;

      this.boomOsc = new p5.Oscillator('sawtooth');
      this.boomEnv = new p5.Envelope();
      this.boomEnv.setADSR(0.01, 0.35, 0.1, 0.45);
      this.boomEnv.setRange(0.65, 0);
      this.boomOsc.start();
      this.boomOsc.amp(0);

      this.initialized = true;
    } catch (err) {
      console.warn('p5.sound 初始化异常:', err);
    }
  }

  getVoice() {
    const v = this.oscPool[this.oscIndex];
    this.oscIndex = (this.oscIndex + 1) % this.oscPool.length;
    return v;
  }

  playWhoosh(speed, mode) {
    if (!this.initialized || this.whooshCooldown > 0) return;
    const freq = constrain(map(speed, 14, 85, 600, 2400), 500, 2600);
    const mult = mode === 'double' ? 0.72 : mode === 'palm' ? 0.85 : 1.0;
    this.noiseFilter.freq(freq * mult);
    this.noiseFilter.res(mode === 'single' ? 6 : 3);
    this.noiseEnv.setRange(mode === 'single' ? 0.28 : 0.42, 0);
    this.noiseEnv.play(this.noise);
    this.whooshCooldown = 7;
  }

  playSlice(baseFreq, comboCount, isHeavy) {
    if (!this.initialized) return;
    const v = this.getVoice();
    const pitchMult = Math.pow(1.06, Math.min(comboCount, 12));
    v.osc.setType(isHeavy ? 'sawtooth' : 'triangle');
    v.osc.freq(baseFreq * pitchMult);
    v.env.setADSR(0.003, 0.09, 0.02, 0.12);
    v.env.setRange(0.42, 0);
    v.env.play(v.osc);

    const v2 = this.getVoice();
    v2.osc.setType('sine');
    v2.osc.freq(baseFreq * pitchMult * 1.5);
    v2.env.setADSR(0.002, 0.05, 0, 0.08);
    v2.env.setRange(0.22, 0);
    v2.env.play(v2.osc);
  }

  playBombExplosion() {
    if (!this.initialized) return;
    this.boomOsc.setType('sawtooth');
    this.boomOsc.freq(130);
    this.boomOsc.freq(32, 0.55);
    this.boomEnv.play(this.boomOsc);

    this.noiseFilter.freq(300);
    this.noiseFilter.res(1.5);
    this.noiseEnv.setADSR(0.01, 0.4, 0.1, 0.4);
    this.noiseEnv.setRange(0.6, 0);
    this.noiseEnv.play(this.noise);
  }

  playFreezeStart() {
    if (!this.initialized) return;
    const notes = [1046.5, 1318.5, 1567.98, 2093.0];
    notes.forEach((n, idx) => {
      setTimeout(() => {
        if (!this.initialized) return;
        const v = this.getVoice();
        v.osc.setType('sine');
        v.osc.freq(n);
        v.env.setADSR(0.01, 0.15, 0.05, 0.25);
        v.env.setRange(0.28, 0);
        v.env.play(v.osc);
      }, idx * 55);
    });
  }

  playShieldBounce() {
    if (!this.initialized) return;
    const v = this.getVoice();
    v.osc.setType('square');
    v.osc.freq(320);
    v.osc.freq(680, 0.12);
    v.env.setADSR(0.005, 0.12, 0, 0.15);
    v.env.setRange(0.32, 0);
    v.env.play(v.osc);
  }

  playMagnetPulse() {
    if (!this.initialized || this.magnetHumCooldown > 0) return;
    const v = this.getVoice();
    v.osc.setType('sine');
    v.osc.freq(220);
    v.osc.freq(330, 0.15);
    v.env.setADSR(0.02, 0.1, 0.02, 0.1);
    v.env.setRange(0.18, 0);
    v.env.play(v.osc);
    this.magnetHumCooldown = 18;
  }

  playSonicRoar() {
    if (!this.initialized) return;
    const chord = [261.63, 329.63, 392.00, 523.25, 659.25, 783.99];
    chord.forEach((freq, i) => {
      setTimeout(() => {
        const v = this.getVoice();
        v.osc.setType('sawtooth');
        v.osc.freq(freq);
        v.osc.freq(freq * 1.5, 0.35);
        v.env.setADSR(0.01, 0.25, 0.1, 0.35);
        v.env.setRange(0.35, 0);
        v.env.play(v.osc);
      }, i * 35);
    });
  }

  playHoverTick(progress) {
    if (!this.initialized) return;
    const v = this.getVoice();
    v.osc.setType('sine');
    v.osc.freq(400 + progress * 600);
    v.env.setADSR(0.002, 0.03, 0, 0.03);
    v.env.setRange(0.15, 0);
    v.env.play(v.osc);
  }

  playButtonConfirm() {
    if (!this.initialized) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      setTimeout(() => {
        const v = this.getVoice();
        v.osc.setType('triangle');
        v.osc.freq(f);
        v.env.setADSR(0.005, 0.12, 0, 0.15);
        v.env.setRange(0.35, 0);
        v.env.play(v.osc);
      }, idx * 60);
    });
  }

  playMissSound() {
    if (!this.initialized) return;
    const v = this.getVoice();
    v.osc.setType('sawtooth');
    v.osc.freq(240);
    v.osc.freq(120, 0.2);
    v.env.setADSR(0.01, 0.15, 0, 0.15);
    v.env.setRange(0.25, 0);
    v.env.play(v.osc);
  }

  tick() {
    if (this.whooshCooldown > 0) this.whooshCooldown--;
    if (this.magnetHumCooldown > 0) this.magnetHumCooldown--;
  }
}

const sfx = new SoundEngine();

// ─── 解决手机竖屏 object-fit: cover 坐标偏移的精准映射函数 ────
function mapVideoNormalizedToScreen(normX, normY) {
  const videoEl = document.getElementById('videoEl');
  const vw = videoEl.videoWidth || 640;
  const vh = videoEl.videoHeight || 480;

  const screenRatio = width / height;
  const videoRatio = vw / vh;

  let renderW, renderH, offsetX, offsetY;
  if (screenRatio > videoRatio) {
    renderW = width;
    renderH = width / videoRatio;
    offsetX = 0;
    offsetY = (height - renderH) / 2;
  } else {
    renderH = height;
    renderW = height * videoRatio;
    offsetX = (width - renderW) / 2;
    offsetY = 0;
  }

  // 视频画面做了水平镜像 scaleX(-1)，所以 X 取 (1 - normX)
  const sx = (1 - normX) * renderW + offsetX;
  const sy = normY * renderH + offsetY;
  return {
    x: constrain(sx, 0, width),
    y: constrain(sy, 0, height)
  };
}

// ─── 水果与炸弹实体类 ─────────────────────────────────────
class Fruit {
  constructor() {
    const isPortrait = height > width;
    this.r = isPortrait ? random(32, 44) : random(38, 54);
    this.x = random(this.r * 1.6, width - this.r * 1.6);
    this.y = height + this.r + 20;

    this.gravity = isPortrait ? 0.30 : 0.35;
    const peakHeight = height * random(0.60, 0.80);
    this.vy = -Math.sqrt(2 * this.gravity * peakHeight);

    const targetX = width * 0.5 + random(-width * 0.26, width * 0.26);
    const flightFrames = Math.abs(this.vy / this.gravity);
    this.vx = (targetX - this.x) / flightFrames;

    this.rot = random(TWO_PI);
    this.spin = random(-0.1, 0.1);

    const bombChance = gameMode === 'classic' ? (score > 25 ? 0.14 : 0.08) : 0;
    this.isBomb = random() < bombChance;

    if (!this.isBomb) {
      let pool = FRUIT_TYPES.filter(f => !f.isGolden);
      let ft = random() < 0.06 ? FRUIT_TYPES[FRUIT_TYPES.length - 1] : random(pool);
      this.emoji = ft.emoji;
      this.color = ft.color;
      this.rind = ft.rind;
      this.juice = ft.juice;
      this.pts = ft.pts;
      this.freq = ft.freq;
      this.isGolden = !!ft.isGolden;
    } else {
      this.emoji = '💣';
      this.color = '#2b2b36';
      this.rind = '#ff5500';
      this.juice = '#ff4400';
      this.pts = 0;
      this.freq = 110;
      this.repelled = false;
    }

    this.alive = true;
    this.sliced = false;
    this.halves = null;
    this.alpha = 255;
  }

  update(timeScale) {
    if (isMagnetActive && !this.isBomb && !this.sliced && cursorX > 0) {
      const dx = cursorX - this.x;
      const dy = cursorY - this.y;
      const d = Math.hypot(dx, dy);
      if (d < 520 && d > 15) {
        this.vx += (dx / d) * 1.45;
        this.vy += (dy / d) * 1.45;
        this.vx *= 0.92;
        this.vy *= 0.92;
      }
    }

    if (isShieldActive && this.isBomb && !this.sliced && palmCenterX > 0) {
      const dx = this.x - palmCenterX;
      const dy = this.y - palmCenterY;
      const d = Math.hypot(dx, dy);
      const shieldRadius = min(width, height) * 0.24;
      if (d < shieldRadius + this.r) {
        const pushAngle = atan2(dy, dx);
        this.vx = cos(pushAngle) * 19;
        this.vy = sin(pushAngle) * 19 - 5;
        if (!this.repelled) {
          this.repelled = true;
          sfx.playShieldBounce();
          shockwaves.push(new Shockwave(this.x, this.y, '#4eff95', 95));
          scoreFloats.push({
            x: this.x,
            y: this.y,
            text: '🛡️ 手刀弹飞炸弹 +2',
            color: '#4eff95',
            life: 45,
            vy: -2.2
          });
          score += 2;
          updateScoreHUD();
        }
      }
    }

    this.x += this.vx * timeScale;
    this.vy += this.gravity * timeScale;
    this.y += this.vy * timeScale;
    this.rot += this.spin * timeScale;

    if (this.x < this.r && this.vx < 0) this.vx *= -0.75;
    if (this.x > width - this.r && this.vx > 0) this.vx *= -0.75;

    if (this.sliced) {
      this.alpha -= 9;
      if (this.halves) {
        this.halves.forEach(h => {
          h.x += h.vx * timeScale;
          h.y += h.vy * timeScale;
          h.vy += this.gravity * timeScale;
          h.rot += h.spin * timeScale;
          h.alpha -= 8;
        });
      }
      if (this.alpha <= 0) this.alive = false;
    } else if (this.y > height + this.r + 40 && this.vy > 0) {
      if (!this.isBomb && gameMode === 'classic') {
        handleFruitMissed(this.x);
      }
      this.alive = false;
    }
  }

  draw() {
    if (!this.alive) return;
    push();
    if (this.sliced && this.halves) {
      this.halves.forEach((h, idx) => {
        if (h.alpha <= 0) return;
        push();
        translate(h.x, h.y);
        rotate(h.rot);
        noStroke();
        fill(red(color(this.color)), green(color(this.color)), blue(color(this.color)), h.alpha);
        if (idx === 0) {
          arc(0, 0, this.r * 2, this.r * 2, PI, TWO_PI, PIE);
        } else {
          arc(0, 0, this.r * 2, this.r * 2, 0, PI, PIE);
        }
        textAlign(CENTER, CENTER);
        textSize(this.r * 1.35);
        fill(255, h.alpha);
        text(this.emoji, 0, idx === 0 ? -this.r * 0.2 : this.r * 0.2);
        pop();
      });
    } else {
      translate(this.x, this.y);
      rotate(this.rot);

      strokeWeight(3.5);
      stroke(this.isBomb ? 'rgba(255,80,0,0.85)' : this.rind);
      fill(this.color);
      circle(0, 0, this.r * 2);

      noStroke();
      fill(255, 255, 255, 70);
      circle(-this.r * 0.28, -this.r * 0.28, this.r * 0.7);

      if (this.isBomb) {
        fill(random() > 0.5 ? '#ffea00' : '#ff3300');
        circle(this.r * 0.55, -this.r * 0.55, random(10, 16));
      }

      textAlign(CENTER, CENTER);
      textSize(this.r * 1.45);
      fill(255);
      text(this.emoji, 0, 2);
    }
    pop();
  }

  slice(sliceAngle = 0) {
    if (this.sliced) return false;
    this.sliced = true;
    const sepSpd = random(4, 7.5);
    this.halves = [
      {
        x: this.x - 10,
        y: this.y,
        vx: -sepSpd + cos(sliceAngle) * 2,
        vy: -random(4.5, 8.5),
        rot: this.rot,
        spin: -0.14,
        alpha: 255
      },
      {
        x: this.x + 10,
        y: this.y,
        vx: sepSpd + cos(sliceAngle) * 2,
        vy: -random(4.5, 8.5),
        rot: this.rot,
        spin: 0.14,
        alpha: 255
      }
    ];
    return true;
  }
}

// ─── 粒子与冲击波 ─────────────────────────────────────────
class Particle {
  constructor(x, y, vx, vy, col, r, life) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.col = color(col);
    this.r = r;
    this.life = life;
    this.maxLife = life;
  }
  update(timeScale) {
    this.x += this.vx * timeScale;
    this.y += this.vy * timeScale;
    this.vy += 0.28 * timeScale;
    this.life--;
  }
  draw() {
    if (this.life <= 0) return;
    push();
    noStroke();
    const a = map(this.life, 0, this.maxLife, 0, 255);
    fill(red(this.col), green(this.col), blue(this.col), a);
    circle(this.x, this.y, this.r * 2);
    pop();
  }
}

class Shockwave {
  constructor(x, y, col, maxR = 110) {
    this.x = x;
    this.y = y;
    this.r = 12;
    this.maxR = maxR;
    this.col = color(col);
    this.life = 26;
    this.maxLife = 26;
  }
  update() {
    this.r += (this.maxR - this.r) * 0.18;
    this.life--;
  }
  draw() {
    if (this.life <= 0) return;
    push();
    noFill();
    const a = map(this.life, 0, this.maxLife, 0, 220);
    stroke(red(this.col), green(this.col), blue(this.col), a);
    strokeWeight(3.5);
    circle(this.x, this.y, this.r * 2);
    pop();
  }
}

// ─── 隔空悬停/点击交互圆钮 ────────────────────────────────
class HoverButton {
  constructor(desktopPos, portraitPos, radius, title, subtitle, accentColor, onTrigger) {
    this.desktopPos = desktopPos;
    this.portraitPos = portraitPos;
    this.baseR = radius;
    this.title = title;
    this.subtitle = subtitle;
    this.accentColor = accentColor;
    this.onTrigger = onTrigger;
    this.progress = 0;
  }

  get layout() {
    const isPortrait = height > width;
    const ratio = isPortrait ? this.portraitPos : this.desktopPos;
    const r = isPortrait ? min(width * 0.21, 78) : this.baseR;
    return { x: width * ratio.x, y: height * ratio.y, r };
  }

  checkImmediateTap(tx, ty) {
    const { x, y, r } = this.layout;
    if (dist(tx, ty, x, y) < r) {
      this.progress = 0;
      sfx.playButtonConfirm();
      this.onTrigger();
      return true;
    }
    return false;
  }

  updateAndDraw() {
    const { x, y, r } = this.layout;
    const d = cursorX > 0 ? dist(cursorX, cursorY, x, y) : 9999;
    const dPalm = palmCenterX > 0 ? dist(palmCenterX, palmCenterY, x, y) : 9999;
    const isHover = min(d, dPalm) < r * 1.15;

    if (isHover) {
      this.progress = min(100, this.progress + 3.6);
      if (frameCount % 6 === 0) {
        sfx.playHoverTick(this.progress / 100);
      }
      if (this.progress >= 100) {
        this.progress = 0;
        sfx.playButtonConfirm();
        this.onTrigger();
        return;
      }
    } else {
      this.progress = max(0, this.progress - 4);
    }

    push();
    translate(x, y);

    strokeWeight(2.5);
    stroke(this.accentColor);
    fill(12, 18, 36, isHover ? 235 : 190);
    circle(0, 0, r * 2);

    if (this.progress > 0) {
      noFill();
      stroke(this.accentColor);
      strokeWeight(6);
      const endAng = map(this.progress, 0, 100, -HALF_PI, TWO_PI - HALF_PI);
      arc(0, 0, r * 2 + 12, r * 2 + 12, -HALF_PI, endAng);
    }

    noStroke();
    fill(255);
    textAlign(CENTER, CENTER);
    textStyle(BOLD);
    textSize(constrain(r * 0.21, 14, 20));
    text(this.title, 0, -8);

    fill(200, 230, 255, 200);
    textStyle(NORMAL);
    textSize(constrain(r * 0.14, 11, 13));
    text(this.subtitle, 0, 16);
    pop();
  }
}

// ─── p5.js 生命周期入口 ───────────────────────────────────
function setup() {
  pixelDensity(1);
  const cnv = createCanvas(windowWidth, windowHeight);
  cnv.parent('canvas-container');

  for (let i = 0; i < 36; i++) {
    snowFlakes.push({
      x: random(width),
      y: random(height),
      r: random(2, 5),
      spd: random(1.5, 4),
      drift: random(-1, 1)
    });
  }

  setupButtons();
  setupDockCardClickEvents();

  const initBtn = document.getElementById('init-audio-btn');
  initBtn.addEventListener('click', async () => {
    sfx.init();
    document.getElementById('boot-overlay').classList.add('hidden');
    document.getElementById('loading-overlay').classList.remove('hidden');
    gameState = 'loading';
    await initCameraMicAndAI();
  });

  setupTouchMouseAndKeyboardFallback();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}

function setupButtons() {
  menuButtons = [
    new HoverButton(
      { x: 0.34, y: 0.56 },
      { x: 0.5, y: 0.44 },
      95,
      '⚔️ 经典街机模式',
      '悬停或点击 · 避开炸弹',
      '#00e5ff',
      () => startGame('classic')
    ),
    new HoverButton(
      { x: 0.66, y: 0.56 },
      { x: 0.5, y: 0.68 },
      95,
      '🌸 90秒禅意狂欢',
      '悬停或点击 · 无炸弹爽切',
      '#ffd700',
      () => startGame('zen')
    )
  ];

  gameOverButtons = [
    new HoverButton(
      { x: 0.36, y: 0.66 },
      { x: 0.30, y: 0.68 },
      88,
      '🔄 再次挑战',
      '悬停或点击重玩',
      '#00ff9d',
      () => startGame(gameMode)
    ),
    new HoverButton(
      { x: 0.64, y: 0.66 },
      { x: 0.70, y: 0.68 },
      88,
      '🏠 返回主菜单',
      '悬停或点击切换',
      '#00e5ff',
      () => enterMenuScreen()
    )
  ];
}

function setupDockCardClickEvents() {
  const cards = document.querySelectorAll('.gesture-card');
  cards.forEach(card => {
    card.addEventListener('pointerdown', e => {
      e.stopPropagation();
      const g = card.getAttribute('data-gesture');
      if (g === 'roar') {
        if (gameState === 'playing' && roarCooldown === 0) {
          triggerSonicRoarUltimate();
        }
      } else {
        currentGesture = g;
        gestureCandidate = g;
        updateGestureDockUI();
      }
    });
  });
}

// ─── 无阻塞摄像头启动 + 本地 MediaPipe 模型后台流式预热 ─────
async function initCameraMicAndAI() {
  const loadingMsg = document.getElementById('loading-msg');
  const videoEl = document.getElementById('videoEl');

  // 第 1 步：请求前置摄像头（带超时保护，绝不卡死在加载页）
  try {
    loadingMsg.textContent = '📷 正在打开前置摄像头...';
      const constraints = {
        video: {
          facingMode: 'user',
          width: { ideal: isMobileDevice ? 480 : 640 },
          height: { ideal: isMobileDevice ? 360 : 480 }
        },
        audio: false
      };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = stream;
    videoEl.setAttribute('playsinline', '');
    videoEl.muted = true;

    // 立即调用 play()，并加 1.5 秒超时兜底，防止 iOS/安卓事件死锁
    await Promise.race([
      videoEl.play().catch(e => console.warn('video play warn:', e)),
      new Promise(r => setTimeout(r, 1500))
    ]);
    cameraActive = true;
  } catch (err) {
    console.warn('摄像头开启失败:', err);
    cameraActive = false;
  }

  // 第 2 步：立刻进入游戏主菜单（绝不让用户在转圈页干等！）
  enterMenuScreen();
  updateGestureDockUI();

  // 第 3 步：后台开启麦克风声控监听
  try {
    mic = new p5.AudioIn();
    mic.start(() => {
      micReady = true;
    });
  } catch (err) {
    console.warn('麦克风未授权:', err);
  }

  // 第 4 步：后台初始化本地 MediaPipe Hands 模型并启动视频帧泵
  if (cameraActive && typeof Hands !== 'undefined') {
    try {
      launchHandTracking(false);

      // 预热看门狗：6 秒仍无任何识别结果，自动切 CPU 推理兼容模式重试一次
      setTimeout(() => {
        if (aiModelReady || gameState === 'boot') return;
        if (!aiRetriedCpu) {
          aiRetriedCpu = true;
          aiErrorMsg = '';
          updateGestureDockUI();
          try {
            if (handsInstance && typeof handsInstance.close === 'function') handsInstance.close();
          } catch (e) {
            console.warn('close old hands:', e);
          }
          launchHandTracking(true);

          setTimeout(() => {
            if (!aiModelReady) {
              aiErrorMsg = '模型加载超时，可直接用触屏/鼠标游玩';
              updateGestureDockUI();
            }
          }, 8000);
        } else if (!aiModelReady) {
          aiErrorMsg = '模型加载超时，可直接用触屏/鼠标游玩';
          updateGestureDockUI();
        }
      }, 6000);
    } catch (err) {
      console.warn('MediaPipe 初始化失败:', err);
      aiErrorMsg = err.message || String(err);
      updateGestureDockUI();
    }
  }
}

// 创建 Hands 实例（统一使用 lite 模型：体积仅 2MB，推理快 3 倍，各端都不会卡初始化）
function launchHandTracking(useCpu) {
  const videoEl = document.getElementById('videoEl');

  const instance = new Hands({
    locateFile: file => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1646424915/${file}`
  });

  instance.setOptions({
    maxNumHands: 1,
    modelComplexity: 0,
    minDetectionConfidence: 0.45,
    minTrackingConfidence: 0.40,
    useCpuInference: !!useCpu
  });

  instance.onResults(onHandResults);
  handsInstance = instance;

  let isSendingFrame = false;
  function pumpVideoFrame() {
    if (instance !== handsInstance) return; // 该实例已被替换，停止本循环

    if (cameraActive && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && !isSendingFrame) {
      isSendingFrame = true;
      // 不 await 超时，避免上一帧未完成时重复 send 造成模型状态错乱
      instance
        .send({ image: videoEl })
        .catch(err => {
          console.warn('Frame send err:', err);
          if (!aiModelReady) {
            aiErrorMsg = err.message || String(err);
            updateGestureDockUI();
          }
        })
        .finally(() => {
          isSendingFrame = false;
        });
    }
    requestAnimationFrame(pumpVideoFrame);
  }
  requestAnimationFrame(pumpVideoFrame);
}

// ─── 5种核心手势识别算法（带防抖稳定器） ──────────────────
function classifyHandGestureRaw(lm) {
  const wrist = lm[0];

  function isFingerExtended(tipIdx, pipIdx, mcpIdx) {
    const tipDist = Math.hypot(lm[tipIdx].x - wrist.x, lm[tipIdx].y - wrist.y);
    const pipDist = Math.hypot(lm[pipIdx].x - wrist.x, lm[pipIdx].y - wrist.y);
    const mcpDist = Math.hypot(lm[mcpIdx].x - wrist.x, lm[mcpIdx].y - wrist.y);
    return tipDist > pipDist * 1.08 && tipDist > mcpDist * 1.28;
  }

  const indexExt = isFingerExtended(8, 6, 5);
  const middleExt = isFingerExtended(12, 10, 9);
  const ringExt = isFingerExtended(16, 14, 13);
  const pinkyExt = isFingerExtended(20, 18, 17);

  const pinchDist = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y);
  const extCount = [indexExt, middleExt, ringExt, pinkyExt].filter(Boolean).length;

  // 1. 👌 捏合手势
  if (pinchDist < 0.058 && (middleExt || ringExt)) {
    return 'pinch';
  }
  // 2. ✊ 握拳手势
  if (extCount === 0) {
    return 'fist';
  }
  // 3. 🖐️ 五指张开（烈焰手刀 + 护盾）
  if (extCount >= 3) {
    return 'palm';
  }
  // 4. ✌️ 双指紫电重剑
  if (indexExt && middleExt && !ringExt) {
    return 'double';
  }
  // 5. ☝️ 单指疾风剑
  return 'single';
}

function onHandResults(results) {
  // 收到第一帧回调即代表 WASM + tflite 模型已经完全就绪
  if (!aiModelReady) {
    aiModelReady = true;
  }

  const detected = results.multiHandLandmarks && results.multiHandLandmarks.length > 0;
  handVisible = detected;

  if (!detected) {
    handLandmarks = null;
    updateGestureDockUI();
    return;
  }

  const lm = results.multiHandLandmarks[0];
  handLandmarks = lm;

  // 手势防抖：连续 3 帧识别为同一手势才切换
  const rawG = classifyHandGestureRaw(lm);
  if (rawG === gestureCandidate) {
    gestureConfirmFrames++;
    if (gestureConfirmFrames >= 3 && currentGesture !== rawG) {
      currentGesture = rawG;
    }
  } else {
    gestureCandidate = rawG;
    gestureConfirmFrames = 1;
  }

  const tipPos = mapVideoNormalizedToScreen(lm[8].x, lm[8].y);
  const palmPos = mapVideoNormalizedToScreen(lm[9].x, lm[9].y);
  palmCenterX = palmPos.x;
  palmCenterY = palmPos.y;

  const bladeX = currentGesture === 'palm' ? lerp(tipPos.x, palmPos.x, 0.35) : tipPos.x;
  const bladeY = currentGesture === 'palm' ? lerp(tipPos.y, palmPos.y, 0.35) : tipPos.y;

  recordCursorMovement(bladeX, bladeY, true);
  updateGestureDockUI();
}

function isCurrentGestureBlade() {
  return (
    currentGesture === 'single' ||
    currentGesture === 'double' ||
    currentGesture === 'palm' ||
    currentGesture === 'pinch'
  );
}

function recordCursorMovement(targetX, targetY, smooth = false) {
  if (cursorX < 0) {
    cursorX = targetX;
    cursorY = targetY;
    prevCursorX = targetX;
    prevCursorY = targetY;
  } else {
    prevCursorX = cursorX;
    prevCursorY = cursorY;
    cursorX = smooth ? lerp(cursorX, targetX, 0.68) : targetX;
    cursorY = smooth ? lerp(cursorY, targetY, 0.68) : targetY;
    handSpeed = dist(prevCursorX, prevCursorY, cursorX, cursorY);

    if (gameState === 'playing' && isCurrentGestureBlade()) {
      const steps = Math.max(1, Math.ceil(handSpeed / 10));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        slashTrail.push({
          x: lerp(prevCursorX, cursorX, t),
          y: lerp(prevCursorY, cursorY, t),
          mode: currentGesture
        });
      }
      if (handSpeed > 16) {
        sfx.playWhoosh(handSpeed, currentGesture);
      }
    }
  }
}

// ─── 更新底部手势图鉴高亮与状态提示 ───────────────────────
function updateGestureDockUI() {
  const cards = document.querySelectorAll('.gesture-card');
  cards.forEach(c => {
    const g = c.getAttribute('data-gesture');
    if (g !== 'roar') {
      c.classList.toggle('active', g === currentGesture);
    }
  });

  const pill = document.getElementById('gesture-status-pill');
  if (!cameraActive) {
    pill.textContent = '🔴 摄像头未开启 · 当前为触屏/鼠标划屏模式';
    return;
  }

  if (!aiModelReady) {
    pill.textContent = aiErrorMsg
      ? `⚠️ AI模型异常(${aiErrorMsg}) · 可直接触屏游玩`
      : '⏳ 摄像头已开启 · AI手势模型后台预热中 (约1~2秒)...';
    return;
  }

  if (!handVisible) {
    pill.textContent = '🟡 AI手势已就绪 · 请将手掌举到镜头前 (离镜头 30~50cm)';
    return;
  }

  const descMap = {
    single: '🟢 已锁定手势：☝️【单指疾风剑】精准切割！',
    double: '🟢 已锁定手势：✌️【双指紫电剑】宽刃切割 · 得分+1！',
    palm: '🟢 已锁定手势：🖐️【烈焰手刀】挥掌切果 + 自动弹飞炸弹！',
    pinch: '🟢 已锁定手势：👌【引力旋涡刃】自动吸附全屏水果并绞碎！',
    fist: '🟢 已锁定手势：✊【寒冰领域】全场慢动作开启！'
  };
  pill.textContent = descMap[currentGesture] || '🟢 手势已锁定';
}

// ─── 游戏主循环 (p5.js draw) ──────────────────────────────
function draw() {
  clear();
  sfx.tick();

  updateMicAndSonicRoar();

  if (gameState === 'menu') {
    drawMenuOverlay();
    drawHandSkeletonAndCursor();
    return;
  }

  if (gameState === 'playing') {
    updateAndDrawGameplay();
    drawHandSkeletonAndCursor();
    return;
  }

  if (gameState === 'gameover') {
    particles.forEach(p => {
      p.update(1);
      p.draw();
    });
    drawGameOverOverlay();
    drawHandSkeletonAndCursor();
  }
}

// ─── 声控狮吼功检测与触发 ─────────────────────────────────
function updateMicAndSonicRoar() {
  if (roarCooldown > 0) roarCooldown--;

  if (micReady && mic) {
    const rawLvl = mic.getLevel();
    micLevel = lerp(micLevel, rawLvl, 0.35);
  } else {
    micLevel = lerp(micLevel, 0, 0.2);
  }

  const pct = constrain(map(micLevel, 0, 0.28, 0, 100), 0, 100);
  const micBar = document.getElementById('mic-bar');
  if (micBar) micBar.style.width = `${pct}%`;

  const roarStatusEl = document.getElementById('roar-status');
  if (roarStatusEl) {
    if (roarCooldown > 0) {
      roarStatusEl.textContent = `${(roarCooldown / 60).toFixed(1)}s`;
      roarStatusEl.className = 'cooldown';
    } else {
      roarStatusEl.textContent = '大喊触发';
      roarStatusEl.className = 'ready';
    }
  }

  if (micLevel > ROAR_THRESHOLD && roarCooldown === 0) {
    if (gameState === 'playing') {
      triggerSonicRoarUltimate();
    } else if (gameState === 'gameover') {
      roarCooldown = 180;
      sfx.playButtonConfirm();
      startGame(gameMode);
    }
  }
}

function triggerSonicRoarUltimate() {
  roarCooldown = ROAR_MAX_CD;
  sfx.playSonicRoar();

  const roarCard = document.querySelector('.gesture-card[data-gesture="roar"]');
  if (roarCard) {
    roarCard.classList.add('active');
    setTimeout(() => roarCard.classList.remove('active'), 1400);
  }

  showSkillBanner('🔊 声控大招：狮吼功震碎全屏！', '#ffd700');
  flashScreen('radial-gradient(circle, rgba(255,215,0,0.75), rgba(255,80,0,0.35), transparent)');

  for (let i = 0; i < 3; i++) {
    setTimeout(() => {
      shockwaves.push(new Shockwave(width / 2, height / 2, '#ffd700', max(width, height) * 0.75));
    }, i * 90);
  }

  fruits.forEach(f => {
    if (!f.alive || f.sliced) return;
    if (f.isBomb) {
      f.alive = false;
      shockwaves.push(new Shockwave(f.x, f.y, '#ff5500', 120));
      scoreFloats.push({
        x: f.x,
        y: f.y,
        text: '💥 震碎炸弹!',
        color: '#ff9933',
        life: 45,
        vy: -2
      });
    } else {
      f.slice(0);
      spawnSliceEffects(f);
      addScore(f.pts + 1, f.x, f.y, '🔊 狮吼');
    }
  });
}

// ─── 游戏核心运行逻辑 ─────────────────────────────────────
function updateAndDrawGameplay() {
  if (gameMode === 'zen') {
    if (millis() - lastSecondMillis >= 1000) {
      zenTimeLeft--;
      lastSecondMillis = millis();
      document.getElementById('timer-val').textContent = `${zenTimeLeft}s`;
      if (zenTimeLeft <= 0) {
        triggerGameOver('⏰ 90秒禅意时间结束！');
        return;
      }
    }
  }

  const wantFreeze = currentGesture === 'fist' && freezeEnergy > 2;
  if (wantFreeze && !isFreezing) {
    sfx.playFreezeStart();
    showSkillBanner('❄️ 寒冰领域：全场慢动作！', '#66d9ff');
  }
  isFreezing = wantFreeze;

  if (isFreezing) {
    freezeEnergy = max(0, freezeEnergy - 0.45);
    if (freezeEnergy <= 2 && !handVisible) currentGesture = 'single';
  } else {
    freezeEnergy = min(100, freezeEnergy + 0.18);
  }
  updateFreezeHUD();

  isMagnetActive = currentGesture === 'pinch';
  if (isMagnetActive) {
    sfx.playMagnetPulse();
  }
  isShieldActive = currentGesture === 'palm';

  const timeScale = isFreezing ? 0.32 : 1.0;

  if (isFreezing) {
    push();
    noFill();
    stroke(0, 195, 255, 110);
    strokeWeight(14);
    rect(0, 0, width, height);
    noStroke();
    fill(200, 245, 255, 190);
    snowFlakes.forEach(sf => {
      sf.y += sf.spd;
      sf.x += sf.drift;
      if (sf.y > height) sf.y = 0;
      if (sf.x > width) sf.x = 0;
      if (sf.x < 0) sf.x = width;
      circle(sf.x, sf.y, sf.r * 2);
    });
    pop();
  }

  spawnTimer += timeScale;
  const spawnInterval = max(26, 72 - floor(score / 8));
  if (spawnTimer >= spawnInterval) {
    spawnTimer = 0;
    const batchCount = random() < 0.35 ? 2 : 1;
    for (let i = 0; i < batchCount; i++) {
      fruits.push(new Fruit());
    }
  }

  if (comboTimer > 0) {
    comboTimer--;
    if (comboTimer === 0) {
      combo = 0;
      document.getElementById('combo-banner').style.opacity = '0';
    }
  }

  drawBladeTrail();
  slashTrail = slashTrail.slice(-30);

  shockwaves = shockwaves.filter(s => s.life > 0);
  shockwaves.forEach(s => {
    s.update();
    s.draw();
  });

  fruits = fruits.filter(f => f.alive);
  fruits.forEach(f => {
    f.update(timeScale);
    f.draw();
  });

  particles = particles.filter(p => p.life > 0);
  particles.forEach(p => {
    p.update(timeScale);
    p.draw();
  });

  checkBladeCollisions();

  scoreFloats = scoreFloats.filter(sf => sf.life > 0);
  scoreFloats.forEach(sf => {
    sf.y += sf.vy;
    sf.life--;
    push();
    textAlign(CENTER, CENTER);
    textStyle(BOLD);
    textSize(isMobileDevice ? 17 : 22);
    const a = map(sf.life, 0, 45, 0, 255);
    const c = color(sf.color);
    fill(red(c), green(c), blue(c), a);
    stroke(0, a * 0.8);
    strokeWeight(3);
    text(sf.text, sf.x, sf.y);
    pop();
  });
}

// ─── 线段与水果圆形碰撞检测 ───────────────────────────────
function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = constrain(t, 0, 1);
  const nx = ax + t * dx - px;
  const ny = ay + t * dy - py;
  return nx * nx + ny * ny;
}

function checkBladeCollisions() {
  if (!isCurrentGestureBlade()) return;

  if (currentGesture === 'pinch' && cursorX > 0) {
    fruits.forEach(f => {
      if (!f.alive || f.sliced || f.isBomb) return;
      if (dist(f.x, f.y, cursorX, cursorY) < f.r + 36) {
        handleFruitSliced(f, false, 0);
      }
    });
  }

  if (slashTrail.length < 2) return;

  const isHeavy = currentGesture === 'double';
  const isPalmBlade = currentGesture === 'palm';
  const hitBuffer = isHeavy || isPalmBlade ? 34 : 20;

  const n = slashTrail.length;
  for (let i = Math.max(0, n - 8); i < n - 1; i++) {
    const a = slashTrail[i];
    const b = slashTrail[i + 1];
    const angle = atan2(b.y - a.y, b.x - a.x);

    fruits.forEach(f => {
      if (!f.alive || f.sliced) return;
      if (f.isBomb && isPalmBlade) return;

      const hitRadiusSq = (f.r + hitBuffer) * (f.r + hitBuffer);
      if (pointToSegmentDistSq(f.x, f.y, a.x, a.y, b.x, b.y) <= hitRadiusSq) {
        handleFruitSliced(f, isHeavy, angle);
      }
    });
  }
}

function handleFruitSliced(f, isHeavy, angle) {
  if (f.isBomb) {
    f.slice(angle);
    sfx.playBombExplosion();
    spawnBombExplosionEffects(f.x, f.y);
    triggerGameOver('💣 误切炸弹！张开五指 🖐️ 手刀可安全弹飞炸弹');
    return;
  }

  f.slice(angle);
  const bonusPts = isHeavy ? f.pts + 1 : f.pts;
  sfx.playSlice(f.freq, combo, isHeavy);
  spawnSliceEffects(f);
  const tag = isHeavy ? '⚡紫电' : currentGesture === 'palm' ? '🔥手刀' : '';
  addScore(bonusPts, f.x, f.y, tag);
}

function spawnSliceEffects(f) {
  const pCount = isMobileDevice ? 14 : 22;
  for (let i = 0; i < pCount; i++) {
    const ang = random(TWO_PI);
    const spd = random(2.5, 9.5);
    particles.push(
      new Particle(
        f.x,
        f.y,
        cos(ang) * spd,
        sin(ang) * spd - 2,
        i % 4 === 0 ? '#ffffff' : f.juice,
        random(3, 6.5),
        random(20, 38)
      )
    );
  }
  shockwaves.push(new Shockwave(f.x, f.y, f.color, f.isGolden ? 150 : 100));
}

function spawnBombExplosionEffects(x, y) {
  flashScreen('radial-gradient(circle, rgba(255,80,0,0.9), rgba(255,0,0,0.5), transparent)');
  const pCount = isMobileDevice ? 32 : 55;
  for (let i = 0; i < pCount; i++) {
    const ang = random(TWO_PI);
    const spd = random(3, 14);
    const col = i % 3 === 0 ? '#ff3300' : i % 3 === 1 ? '#ffcc00' : '#ffffff';
    particles.push(new Particle(x, y, cos(ang) * spd, sin(ang) * spd - 3, col, random(4, 8), 42));
  }
  shockwaves.push(new Shockwave(x, y, '#ff4400', 200));
}

function addScore(pts, x, y, prefix = '') {
  combo++;
  comboTimer = 95;
  const mult = combo >= 6 ? 3 : combo >= 3 ? 2 : 1;
  const totalGain = pts * mult;
  score += totalGain;
  updateScoreHUD();

  const label = `${prefix} +${totalGain}${mult > 1 ? ` (x${mult})` : ''}`.trim();
  scoreFloats.push({
    x: constrain(x, 60, width - 60),
    y,
    text: label,
    color: mult > 1 ? '#ffd700' : '#ffffff',
    life: 45,
    vy: -1.9
  });

  if (combo >= 3) {
    const banner = document.getElementById('combo-banner');
    banner.textContent = `${combo} 连击 COMBO! 🔥 ×${mult}`;
    banner.style.opacity = '1';
  }
}

function handleFruitMissed(x) {
  missed++;
  sfx.playMissSound();
  updateMissedHUD();
  scoreFloats.push({
    x: constrain(x, 70, width - 70),
    y: height - 90,
    text: '❌ 漏掉水果',
    color: '#ff3355',
    life: 40,
    vy: -1.5
  });
  if (missed >= MAX_MISSED) {
    triggerGameOver('🍎 漏掉满 10 个水果！');
  }
}

// ─── 绘制不同属性的刀光、护盾、磁力旋涡与手部骨骼 ─────────
function drawBladeTrail() {
  if (slashTrail.length < 2 || !isCurrentGestureBlade()) return;

  push();
  for (let i = 1; i < slashTrail.length; i++) {
    const t = i / slashTrail.length;
    const p0 = slashTrail[i - 1];
    const p1 = slashTrail[i];

    let glowColor = `rgba(0, 229, 255, ${t * 0.85})`;
    let bladeWidth = 11;
    if (p1.mode === 'double') {
      glowColor = `rgba(205, 80, 255, ${t * 0.9})`;
      bladeWidth = 20;
    } else if (p1.mode === 'palm') {
      glowColor = `rgba(78, 255, 149, ${t * 0.88})`;
      bladeWidth = 22;
    } else if (p1.mode === 'pinch') {
      glowColor = `rgba(255, 200, 0, ${t * 0.88})`;
      bladeWidth = 14;
    }

    strokeCap(ROUND);
    stroke(glowColor);
    strokeWeight(bladeWidth * t);
    line(p0.x, p0.y, p1.x, p1.y);

    stroke(255, 255, 255, t * 240);
    strokeWeight(bladeWidth * 0.32 * t);
    line(p0.x, p0.y, p1.x, p1.y);
  }
  pop();
}

function drawHandSkeletonAndCursor() {
  if (!handVisible && cursorX < 0) return;

  push();
  if (handLandmarks) {
    const chains = [
      [0, 1, 2, 3, 4],
      [0, 5, 6, 7, 8],
      [0, 9, 10, 11, 12],
      [0, 13, 14, 15, 16],
      [0, 17, 18, 19, 20]
    ];
    stroke(0, 255, 200, 160);
    strokeWeight(2.5);
    noFill();
    chains.forEach(chain => {
      beginShape();
      chain.forEach(idx => {
        const pt = mapVideoNormalizedToScreen(handLandmarks[idx].x, handLandmarks[idx].y);
        vertex(pt.x, pt.y);
      });
      endShape();
    });
  }

  const shieldSize = min(width, height) * 0.36;
  if (currentGesture === 'palm' && palmCenterX > 0) {
    noFill();
    stroke(78, 255, 149, 210);
    strokeWeight(3.5);
    circle(palmCenterX, palmCenterY, shieldSize + sin(frameCount * 0.15) * 10);
    fill(78, 255, 149, 28);
    circle(palmCenterX, palmCenterY, shieldSize - 10);
  } else if (currentGesture === 'pinch' && cursorX > 0) {
    noFill();
    stroke(255, 190, 0, 210);
    strokeWeight(3);
    for (let r = 25; r <= 100; r += 25) {
      const offset = (frameCount * 3 + r) % 100;
      circle(cursorX, cursorY, (110 - offset) * 2);
    }
  }

  if (cursorX > 0 && cursorY > 0) {
    const colorMap = {
      single: '#00e5ff',
      double: '#d580ff',
      pinch: '#ffcc00',
      fist: '#66d9ff',
      palm: '#4eff95'
    };
    const col = colorMap[currentGesture] || '#00e5ff';
    noStroke();
    fill(col);
    circle(cursorX, cursorY, 18);
    stroke(255);
    strokeWeight(2.5);
    noFill();
    circle(cursorX, cursorY, 28 + sin(frameCount * 0.2) * 4);
  }
  pop();
}

// ─── 主菜单与结算画面绘制 ─────────────────────────────────
function drawMenuOverlay() {
  push();
  fill(6, 10, 24, 145);
  rect(0, 0, width, height);

  const isPortrait = height > width;
  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  fill('#ffffff');
  textSize(constrain(width * 0.06, 22, 44));
  text('🍉 手势切水果 · 选择模式', width / 2, isPortrait ? height * 0.15 : height * 0.20);

  fill(handVisible ? '#4eff95' : '#ffd166');
  textStyle(BOLD);
  textSize(constrain(width * 0.034, 13, 18));
  let statusHint = '👋 请把右手举到摄像头前（或直接点击圆圈开始）';
  if (handVisible) {
    statusHint = '✅ 已识别到你的手！把手指移到下方圆圈上即可开始';
  } else if (cameraActive && !aiModelReady) {
    statusHint = '⏳ AI 手势模型后台预热中(1~2秒)，也可直接点击圆圈开始';
  }
  text(statusHint, width / 2, isPortrait ? height * 0.23 : height * 0.29);

  menuButtons.forEach(btn => btn.updateAndDraw());
  pop();
}

let gameOverReasonText = '';
function drawGameOverOverlay() {
  push();
  fill(6, 8, 18, 195);
  rect(0, 0, width, height);

  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  fill('#ff4d6d');
  textSize(constrain(width * 0.08, 32, 54));
  text('GAME OVER', width / 2, height * 0.20);

  fill('#ffd166');
  textSize(constrain(width * 0.04, 14, 20));
  text(gameOverReasonText, width / 2, height * 0.29);

  fill('#ffffff');
  textSize(constrain(width * 0.12, 46, 68));
  text(score, width / 2, height * 0.41);

  fill('rgba(255,255,255,0.65)');
  textSize(constrain(width * 0.03, 12, 14));
  text('最终得分（悬停圆环、点击圆环或大喊一声重玩！）', width / 2, height * 0.50);

  gameOverButtons.forEach(btn => btn.updateAndDraw());
  pop();
}

// ─── 状态切换与 HUD 辅助函数 ──────────────────────────────
function enterMenuScreen() {
  document.getElementById('loading-overlay').classList.add('hidden');
  document.getElementById('hud').classList.add('hidden');
  gameState = 'menu';
}

function startGame(mode) {
  gameMode = mode;
  score = 0;
  missed = 0;
  combo = 0;
  comboTimer = 0;
  spawnTimer = 0;
  freezeEnergy = 100;
  zenTimeLeft = 90;
  lastSecondMillis = millis();

  fruits = [];
  particles = [];
  shockwaves = [];
  scoreFloats = [];
  slashTrail = [];

  document.getElementById('hud').classList.remove('hidden');
  document.getElementById('mode-badge').textContent =
    mode === 'classic' ? '⚔️ 经典街机' : '🌸 90s 禅意';

  document.getElementById('lives-wrap').classList.toggle('hidden', mode !== 'classic');
  document.getElementById('timer-wrap').classList.toggle('hidden', mode !== 'zen');
  document.getElementById('timer-val').textContent = '90s';

  updateScoreHUD();
  updateMissedHUD();
  updateFreezeHUD();
  updateGestureDockUI();
  gameState = 'playing';
}

function triggerGameOver(reason) {
  gameOverReasonText = reason;
  gameState = 'gameover';
  document.getElementById('combo-banner').style.opacity = '0';
}

function updateScoreHUD() {
  document.getElementById('score-val').textContent = score;
}

function updateMissedHUD() {
  const container = document.getElementById('missed-icons');
  container.innerHTML = '';
  for (let i = 0; i < MAX_MISSED; i++) {
    const dot = document.createElement('div');
    dot.className = 'missed-dot' + (i < missed ? ' hit' : '');
    container.appendChild(dot);
  }
}

function updateFreezeHUD() {
  const pct = Math.round(freezeEnergy);
  document.getElementById('freeze-pct').textContent = `${pct}%`;
  document.getElementById('freeze-bar').style.width = `${pct}%`;
}

let skillBannerTimer = null;
function showSkillBanner(text, borderColor) {
  const el = document.getElementById('skill-banner');
  el.textContent = text;
  el.style.borderColor = borderColor;
  el.style.color = borderColor;
  el.style.opacity = '1';
  if (skillBannerTimer) clearTimeout(skillBannerTimer);
  skillBannerTimer = setTimeout(() => {
    el.style.opacity = '0';
  }, 1600);
}

function flashScreen(bgGradient) {
  const flash = document.getElementById('screen-flash');
  flash.style.background = bgGradient;
  flash.style.opacity = '1';
  setTimeout(() => {
    flash.style.opacity = '0';
  }, 240);
}

// ─── 手机多点触控 + 电脑鼠标/键盘兜底控制 ─────────────────
function setupTouchMouseAndKeyboardFallback() {
  window.addEventListener(
    'touchstart',
    e => {
      if (e.target.closest('#boot-overlay') || e.target.closest('#gesture-dock')) return;
      const t = e.touches[0];
      if (!t) return;

      if (gameState === 'menu') {
        menuButtons.forEach(btn => btn.checkImmediateTap(t.clientX, t.clientY));
      } else if (gameState === 'gameover') {
        gameOverButtons.forEach(btn => btn.checkImmediateTap(t.clientX, t.clientY));
      }

      if (!handVisible) {
        if (e.touches.length >= 2) {
          currentGesture = 'double';
        }
        cursorX = t.clientX;
        cursorY = t.clientY;
        palmCenterX = cursorX;
        palmCenterY = cursorY;
        updateGestureDockUI();
      }
    },
    { passive: false }
  );

  window.addEventListener(
    'touchmove',
    e => {
      if (e.target.closest('#boot-overlay') || e.target.closest('#gesture-dock')) return;
      e.preventDefault();
      if (handVisible) return;
      const t = e.touches[0];
      if (!t) return;

      if (e.touches.length >= 2 && (currentGesture === 'single' || currentGesture === 'double')) {
        currentGesture = 'double';
      }
      palmCenterX = t.clientX;
      palmCenterY = t.clientY;
      recordCursorMovement(t.clientX, t.clientY, false);
      updateGestureDockUI();
    },
    { passive: false }
  );

  window.addEventListener('mousedown', e => {
    if (e.target.closest('#boot-overlay') || e.target.closest('#gesture-dock')) return;
    if (gameState === 'menu') {
      menuButtons.forEach(btn => btn.checkImmediateTap(e.clientX, e.clientY));
    } else if (gameState === 'gameover') {
      gameOverButtons.forEach(btn => btn.checkImmediateTap(e.clientX, e.clientY));
    }
  });

  window.addEventListener('mousemove', e => {
    if (handVisible) return;
    palmCenterX = e.clientX;
    palmCenterY = e.clientY;
    recordCursorMovement(e.clientX, e.clientY, false);
    updateGestureDockUI();
  });

  window.addEventListener('keydown', e => {
    if (e.key === '1') currentGesture = 'single';
    if (e.key === '2') currentGesture = 'double';
    if (e.key === '3') currentGesture = 'palm';
    if (e.key === '4') currentGesture = 'pinch';
    if (e.key === '5') currentGesture = 'fist';
    if (e.key === ' ' && gameState === 'playing' && roarCooldown === 0) {
      triggerSonicRoarUltimate();
    }
    updateGestureDockUI();
  });
}
