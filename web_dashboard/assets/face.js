/* ------------------------------------------------------------------
   FaceView — dựng lại drawFace() của robot_ai.ino trên canvas.
   Toạ độ logic 240×240, buffer 480×480 (dpr 2) cho nét.
   Không đụng tới firmware; tham số đọc từ face_params.json (bản sao).
   ------------------------------------------------------------------ */
(function () {
  'use strict';

  const W = 240;
  const TAU = Math.PI * 2;
  const BG = '#000000';
  const WHITE = '#ffffff';
  const CYAN = '#00ffff';
  const PINK = '#e6465a';
  const ZCOL = '#848184';
  const BLUSH = '255,110,135';

  // giống animType() + bảng ANIM trong face_tuner.py
  const ANIM = {
    dizzy: 'spin', crying: 'tears', excited: 'pulse', surprised: 'pulse',
    happy: 'blush', joyful: 'blush', love: 'blush', playful: 'blush',
    angry: 'shake', furious: 'shake', frustrated: 'shake',
    sleepy: 'zzz', sleeping: 'zzz', tickled: 'tickle',
  };

  class FaceView {
    constructor(canvas, params) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.params = params || {};
      this.emotion = 'neutral';
      this.state = 'IDLE';
      this.mic = 0;
      this.t0 = performance.now();
      this.blinkAt = -1e9;
      this.nextBlink = this.t0 + 2300;
      this.k = canvas.width / W;
      this.raf = 0;
      this.last = 0;
      this.demoUntil = 0;
      this._frame = this._frame.bind(this);
    }

    start() { if (!this.raf) this.raf = requestAnimationFrame(this._frame); }
    stop() { cancelAnimationFrame(this.raf); this.raf = 0; }
    setParams(p) { if (p && p.neutral) this.params = p; }
    setEmotion(e) { this.emotion = e || 'neutral'; }
    setState(s) { this.state = s || 'IDLE'; }
    setMic(n) { this.mic = Math.max(0, Math.min(8, Math.round(n) || 0)); }

    blink() {
      const now = performance.now();
      this.blinkAt = now - this.t0;
      this.nextBlink = this.blinkAt + 2600 + Math.random() * 2800;
    }
    demoSpeak(ms) { this.demoUntil = performance.now() + (ms || 2000); }
    demoState(ms) { return this.demoUntil > performance.now(); }

    _frame(now) {
      this.raf = requestAnimationFrame(this._frame);
      if (now - this.last < 33) return;
      this.last = now;
      const t = now - this.t0;
      let st = this.state;
      if (this.demoUntil) {
        if (this.demoUntil > now) st = 'SPEAK';
        else this.demoUntil = 0;
      }
      this._draw(t, st);
    }

    /* ---------------- hình học ---------------- */
    _ellipse(cx, cy, rx, ry, c) {
      if (rx <= 0 || ry <= 0) return;
      const ctx = this.ctx;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
      ctx.fill();
    }
    _circle(cx, cy, r, c) { this._ellipse(cx, cy, r, r, c); }
    _rect(x, y, w, h, c) {
      if (w <= 0 || h <= 0) return;
      const ctx = this.ctx;
      ctx.fillStyle = c;
      ctx.fillRect(x, y, w, h);
    }
    _rrect(x, y, w, h, r, c) {
      if (w <= 0 || h <= 0) return;
      const ctx = this.ctx;
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.fillStyle = c;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, y, w, h, r);
      } else {
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      }
      ctx.fill();
    }
    _tri(a, b, c, col) {
      const ctx = this.ctx;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.closePath();
      ctx.fill();
    }
    _mouthArc(cx, cy, rx, ry, th, smile, col) {
      this._ellipse(cx, cy, rx, ry, col);
      this._ellipse(cx, cy, rx - th, ry - th, BG);
      if (smile) this._rect(cx - rx - 1, cy - ry - 1, 2 * rx + 3, ry + 1, BG);
      else this._rect(cx - rx - 1, cy, 2 * rx + 3, ry + 2, BG);
    }
    _eye(cx, cy, rx, ry, col, pr, gx, gy) {
      if (ry < 4) { this._rrect(cx - rx, cy - 2, 2 * rx, 4, 2, col); return; }
      this._ellipse(cx, cy, rx, ry, col);
      if (ry > 14 && pr > 0) {
        this._circle(cx + gx, cy + gy, pr, BG);
        this._circle(cx + gx + 4, cy + gy - 4, 3, WHITE);
      }
    }
    _heart(cx, cy, s, col) {
      this._circle(cx - s * 0.42, cy - s * 0.22, s * 0.48, col);
      this._circle(cx + s * 0.42, cy - s * 0.22, s * 0.48, col);
      this._tri([cx - s * 0.88, cy - s * 0.02], [cx + s * 0.88, cy - s * 0.02],
                [cx, cy + s * 1.02], col);
    }
    _soft(cx, cy, rx, ry, a) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, 'rgba(' + BLUSH + ',' + a + ')');
      g.addColorStop(0.55, 'rgba(' + BLUSH + ',' + (a * 0.82).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + BLUSH + ',0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    _blink(t) {
      if (t >= this.nextBlink) {
        this.blinkAt = t;
        this.nextBlink = t + 2500 + Math.random() * 3000;
      }
      const d = t - this.blinkAt;
      if (d >= 0 && d < 160) {
        const f = d < 80 ? 1 - d / 80 : (d - 80) / 80;
        return Math.max(0.08, f);
      }
      return 1;
    }

    /* ---------------- một frame ---------------- */
    _draw(t, st) {
      const ctx = this.ctx;
      const P = this.params;
      ctx.setTransform(this.k, 0, 0, this.k, 0, 0);
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, W);

      const p = P[this.emotion] || P.neutral;
      const neutral = P.neutral || p;
      if (!p) return;

      let anim = ANIM[this.emotion] || 'default';
      let shown = p;
      if (st === 'LISTEN' || st === 'THINK') {
        shown = neutral;
        if (this.emotion !== 'neutral') anim = 'default';
      }

      const tickle = anim === 'tickle';
      const ticklePh = tickle ? ((t % 8000) / 8000) : 0;
      const ticklePeek = tickle && ticklePh >= 0.30 && ticklePh < 0.52;
      const tickleShut = tickle && ticklePh >= 0.52 && ticklePh < 0.76;

      const ec = st === 'LISTEN' ? CYAN : WHITE;
      const open = this._blink(t);
      const pulse = anim === 'pulse' ? 1 + 0.08 * Math.sin(t / 400) : 1;

      // ---- mắt ----
      const ex = [78, 162];
      const ey = 100;
      let gx, gy;
      if (anim === 'spin') { gx = Math.cos(t / 250) * 6; gy = Math.sin(t / 250) * 5; }
      else if (anim === 'shake') { gx = Math.sin(t / 80) * 4; gy = Math.sin(t / 110) * 2; }
      else if (tickle) { gx = Math.sin(t / 95) * 2 - 7; gy = 4 + Math.sin(t / 120); }
      else {
        gx = Math.sin(t / 1700) * (shown.gazeX || 0);
        gy = Math.sin(t / 2300) * (shown.gazeY || 0);
      }
      if (st === 'THINK') { gx = 10; gy = -12; }

      for (let i = 0; i < 2; i++) {
        const cx = ex[i];
        const left = i === 0;
        let style = shown.eyeStyle | 0;
        if (i === 1 && shown.eyeStyleR >= 0) style = shown.eyeStyleR | 0;
        const col = shown.color === 1 ? CYAN : ec;
        let dy = shown.eyeDy || 0;
        if (tickle) {
          dy += Math.round(Math.sin(t / 80 + i * 0.8) * 2);
          if (tickleShut) style = 4;
        }

        if (style === 1 || style === 4) {           // arc ^ / arc u
          let arx = 24, ary = 20, ath = 8;
          if (anim === 'pulse') {
            arx += 3 * Math.sin(t / 400);
            ary += 3 * Math.sin(t / 400);
            ath += 2 * Math.sin(t / 400);
          } else if (tickle) {
            const k = Math.abs(Math.sin(t / 110 + i * 0.5));
            const boost = tickleShut ? 1.6 : 1;
            arx = 23 + Math.round(k * 2 * boost);
            ary = 18 + Math.round(k * 2 * boost);
            ath = 8 + Math.round(k * boost);
          }
          this._mouthArc(cx, ey + dy, arx, ary, ath, style === 4, col);
        } else if (style === 2) {                    // thanh ngang
          this._rrect(cx - 24, ey + dy - 3, 48, 6, 3, col);
        } else if (style === 3) {                    // chữ nhật rỗng (neutral)
          const ph = Math.floor(t / 1500) % 4;
          let lx, ly;
          if (ph === 0) { lx = -1; ly = -1; }
          else if (ph === 1) { lx = 1; ly = 1; }
          else if (ph === 2) { lx = -1; ly = 1; }
          else { lx = 1; ly = -1; }
          let ox, oy;
          if (anim === 'spin') { ox = Math.cos(t / 250) * 6; oy = Math.sin(t / 250) * 5; }
          else { ox = lx * (shown.gazeX || 0); oy = ly * (shown.gazeY || 0); }
          const w = (shown.eyeRx || 0) * 2;
          let h = (shown.eyeRy || 0) * 2 * open;
          if (h < 4) h = 4;
          const th = 3, r = 7;
          if (open < 0.3) {
            this._mouthArc(cx + ox, ey + oy, 23, 6, 3, false, col);
          } else {
            this._rrect(cx + ox - w / 2, ey + oy - h / 2, w, h, r, col);
            const ri = Math.max(1, r - th);
            this._rrect(cx + ox - w / 2 + th, ey + oy - h / 2 + th, w - 2 * th, h - 2 * th, ri, BG);
          }
        } else {                                     // ellipse
          let pr = shown.pupil || 0;
          let erx = shown.eyeRx || 0;
          let ery = shown.eyeRy || 0;
          let gx2 = gx, gy2 = gy;
          let lidD = shown.lidDepth || 0;
          if (anim === 'pulse') pr = Math.max(3, pr + Math.round(3 * Math.sin(t / 400)));
          if (anim === 'pulse') {
            erx = Math.max(4, Math.round(erx * pulse));
            ery = Math.max(4, Math.round(ery * pulse));
          }
          if (tickle) {
            if (ticklePeek) {
              erx = Math.max(10, shown.eyeRx || 0);
              ery = Math.round((shown.eyeRy || 0) * 1.02);
              gx2 = -11; gy2 = 7;
              lidD -= 4;
            } else {
              ery = Math.max(8, Math.round((shown.eyeRy || 0) * 0.66));
              gx2 = (shown.gazeX || 0) + Math.round(Math.sin(t / 95) * 2);
              gy2 = shown.gazeY || 0;
              pr = Math.max(5, (shown.pupil || 0) - 1);
              lidD += 2;
            }
            if (lidD < 3) lidD = 3;
          }
          this._eye(cx, ey + dy, erx, Math.round(ery * open), col, pr, Math.round(gx2), Math.round(gy2));

          const lid = shown.lid | 0;
          if (lid === 1 || lid === 2) {
            const top = ey + dy - (shown.eyeRy || 0) - 2;
            const d = lidD;
            const rx = shown.eyeRx || 0;
            const inner = lid === 1;
            if (left) this._tri([cx - rx - 3, top], [cx + rx + 3, top], [inner ? cx + rx + 3 : cx - rx - 3, top + d], BG);
            else this._tri([cx - rx - 3, top], [cx + rx + 3, top], [inner ? cx - rx - 3 : cx + rx + 3, top + d], BG);
          }
        }
      }

      // ---- miệng ----
      const mx = shown.mouthX == null ? 120 : shown.mouthX;
      let my = shown.mouthY == null ? 177 : shown.mouthY;
      let mrx = shown.mouthRx || 0;
      let mry = shown.mouthRy || 0;
      let mth = shown.mouthTh || 0;

      if (st === 'SPEAK') {
        const ry = 6 + Math.abs(Math.sin(t / 110)) * 16;
        this._ellipse(120, 175, 24, ry, PINK);
      } else if (st === 'THINK') {
        const a = Math.floor(t / 300) % 3;
        for (let k = 0; k < 3; k++) this._circle(100 + 20 * k, 182, k === a ? 7 : 4, WHITE);
      } else if (st === 'LISTEN') {
        this._circle(120, 178, 8, WHITE);
        this._circle(120, 178, 4, BG);
      } else {
        if (anim === 'pulse') {
          mrx += 3 * Math.sin(t / 400);
          mry += 2 * Math.sin(t / 400);
          mth += 2 * Math.sin(t / 400);
        }
        const ms = shown.mouthStyle | 0;
        if (tickle && ms === 0) {
          if (ticklePeek) {
            mrx = Math.max(10, mrx - 3);
            mry = Math.max(7, mry - 2);
            my += 1;
          } else if (tickleShut) {
            mrx += 3 + Math.round(Math.sin(t / 120) * 2);
            mry += 2 + Math.round(Math.abs(Math.sin(t / 130)) * 2);
            my += Math.round(Math.sin(t / 110));
          } else {
            mrx += Math.round(Math.sin(t / 130) * 1.5);
            mry += Math.round(Math.abs(Math.sin(t / 150)) * 1.5);
            my += Math.round(Math.sin(t / 105));
          }
        }
        if (ms === 0) this._mouthArc(mx, my, mrx, mry, mth, true, WHITE);
        else if (ms === 1) this._mouthArc(mx, my, mrx, mry, mth, false, WHITE);
        else if (ms === 2) {
          this._ellipse(mx, my, Math.max(2, mrx), Math.max(2, mry), WHITE);
          this._ellipse(mx, my, Math.max(1, mrx - mth), Math.max(1, mry - mth), BG);
        } else if (ms === 3) {
          const ry = mry + 2 * Math.sin(t / 600);
          this._ellipse(mx, my, mrx, Math.max(1, ry), WHITE);
        } else if (ms === 4) {
          this._rrect(mx - mrx, my - mry, 2 * mrx, 2 * mry, shown.mouthR || 2, WHITE);
        } else if (ms === 5) {
          this._ellipse(mx, my, mrx, mry, PINK);
        } else if (ms === 6) {
          this._circle(mx, my, mrx, WHITE);
          this._circle(mx, my, Math.max(1, mrx - mth), BG);
        }
      }

      // ---- blush ----
      let blushA = shown.blush || 0;
      if (anim === 'blush') blushA *= 0.65 + 0.35 * Math.sin(t / 600);
      else if (tickle) {
        let factor;
        if (ticklePeek) factor = 1;
        else if (tickleShut) factor = 0.90 + 0.10 * Math.sin(t / 170);
        else factor = 0.75 + 0.25 * Math.sin(t / 210);
        blushA = Math.min(1, blushA * factor);
      }
      if (blushA > 0.02) {
        this._soft(62, 152, 20, 11, blushA);
        this._soft(178, 152, 20, 11, blushA);
      }

      // ---- z z ----
      if (shown.extra === 1) {
        let dz = 0, dx = 0;
        if (anim === 'zzz') {
          dz = (Math.floor(t / 400) % 3) * 4 + Math.sin(t / 900) * 2;
          dx = Math.sin(t / 1200) * 3;
        }
        ctx.fillStyle = ZCOL;
        ctx.font = 'italic 700 22px "Avenir Next", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('z', 176 + dx, 42 - dz);
        ctx.fillText('Z', 198 + dx, 22 - dz / 2);
      }

      // ---- nước mắt ----
      if (anim === 'tears') {
        const phase = (t / 30) % 40;
        for (const xi of ex) {
          const base = ey + (shown.eyeRy || 0) + 2;
          for (let d = 0; d < 3; d++) {
            const yy = base + phase + d * 14;
            if (yy < 234) {
              this._circle(xi - 6 + (d % 2) * 3, yy, 3, '#5aaaff');
              this._circle(xi - 6 + (d % 2) * 3, yy - 10, 2, '#7cc0ff');
            }
          }
        }
      }

      // ---- tickled: tim hồng, nước mắt cười, vệt run ----
      if (tickle) {
        if (!tickleShut) {
          const bob = Math.sin(t / 260);
          if (ticklePeek) {
            this._heart(188, 52 + Math.round(bob * 3), 7, '#ff96af');
          } else {
            this._heart(52, 56 + Math.round(bob * 3), 6, '#ff96af');
            this._heart(192, 68 + Math.round(-bob * 2), 5, '#ffaabe');
          }
        }
        if (tickleShut) {
          const drop = (t % 800) / 800;
          for (const xi of [60, 180]) {
            const yy = ey + (shown.eyeRy || 0) + 10 + Math.round(drop * 26);
            if (yy < 232) {
              this._circle(xi, yy, 3, '#78beff');
              this._circle(xi, yy - 8, 2, '#aadcff');
            }
          }
        }
        if (!ticklePeek) {
          const rr = 78 + Math.round(Math.abs(Math.sin(t / 140)) * 3);
          const y1 = 120 + Math.round(Math.sin(t / 100) * 2);
          this._circle(120 - rr, y1, 2, '#bebebe');
          this._circle(120 + rr, y1, 2, '#bebebe');
        }
      }

      // ---- vòng sáng theo mic khi đang nghe ----
      if (st === 'LISTEN') {
        const th = Math.max(1, Math.min(8, this.mic));
        ctx.strokeStyle = CYAN;
        ctx.lineWidth = 1;
        for (let k = 0; k < th; k++) {
          ctx.beginPath();
          ctx.arc(120, 120, 119 - k, 0, TAU);
          ctx.stroke();
        }
      }
    }
  }

  window.FaceView = FaceView;
})();
