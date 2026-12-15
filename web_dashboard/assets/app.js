/* ------------------------------------------------------------------
   Robot AI · Log thật
   Client WebSocket cho Server_AI.py — chỉ dùng server thật.
   Vai trò: ESP32 (thu mic / nạp WAV / sine) → PCM16 16 kHz → "END"
            nhận JSON cảm xúc, PCM trả về, "DONE" và hiển thị log.
   ------------------------------------------------------------------ */
/* global FACE_PARAMS, FaceView */
(() => {
  'use strict';

  /* ================= tiện ích ================= */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const on = (el, ev, fn, opts) => el && el.addEventListener(ev, fn, opts);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const EMO = [
    'neutral', 'happy', 'excited', 'joyful', 'love', 'proud', 'relaxed', 'grateful',
    'playful', 'sad', 'angry', 'furious', 'disappointed', 'frustrated', 'lonely',
    'guilty', 'shy', 'curious', 'confused', 'surprised', 'thinking', 'focused',
    'suspicious', 'bored', 'sleepy', 'sleeping', 'tired', 'sick', 'dizzy',
    'wink', 'winking', 'crying', 'tickled',
  ];
  const EMO_VI = {
    neutral: 'bình thường', happy: 'vui', excited: 'phấn khích', joyful: 'hân hoan',
    love: 'yêu thương', proud: 'tự hào', relaxed: 'thư giãn', grateful: 'biết ơn',
    playful: 'tinh nghịch', sad: 'buồn', angry: 'giận', furious: 'giận dữ',
    disappointed: 'thất vọng', frustrated: 'bực bội', lonely: 'cô đơn', guilty: 'có lỗi',
    shy: 'ngại ngùng', curious: 'tò mò', confused: 'bối rối', surprised: 'ngạc nhiên',
    thinking: 'suy nghĩ', focused: 'tập trung', suspicious: 'nghi ngờ', bored: 'chán',
    sleepy: 'buồn ngủ', sleeping: 'đang ngủ', tired: 'mệt', sick: 'ốm',
    dizzy: 'chóng mặt', wink: 'nháy mắt', winking: 'nháy mắt', crying: 'khóc',
    tickled: 'ngại ngùng, thích được chọc ghẹo',
  };
  const STATE_VI = { IDLE: 'IDLE · chờ', LISTEN: 'ĐANG NGHE', THINK: 'ĐANG NGHĨ', SPEAK: 'ĐANG NÓI' };

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const stripVi = (s) => String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
  const pad2 = (n, l = 2) => String(n).padStart(l, '0');
  const fmtClock = (ts) => {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad2(d.getMilliseconds(), 3)}`;
  };
  const fmtBytes = (n) => {
    n = +n || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  };
  const download = (name, text, type) => {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2500);
  };
  const csvCell = (v) => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  /* ================= DOM ================= */
  const dom = {
    face: $('#face'),
    emoName: $('#emoName'),
    emoVi: $('#emoVi'),
    faceState: $('#faceState'),
    pad: $('#pad'),
    faceFile: $('#faceFile'),

    wsUrl: $('#wsUrl'),
    btnConnect: $('#btnConnect'),
    btnPing: $('#btnPing'),
    autoRe: $('#autoRe'),
    connDot: $('#connDot'),
    connText: $('#connText'),
    linkHint: $('#linkHint'),
    liveDot: $('#liveDot'),
    liveText: $('#liveText'),
    liveSub: $('#liveSub'),
    rxBytes: $('#rxBytes'),
    txBytes: $('#txBytes'),

    btnMic: $('#btnMic'),
    wavFile: $('#wavFile'),
    wavLabel: $('#wavLabel'),
    btnTone: $('#btnTone'),
    micFill: $('#micFill'),
    micVal: $('#micVal'),
    recTime: $('#recTime'),
    wave: $('#wave'),
    waveHint: $('#waveHint'),
    pipeline: $('#pipeline'),
    turnMs: $('#turnMs'),
    turnAudio: $('#turnAudio'),
    vol: $('#vol'),
    playCard: $('#card-play'),

    viewTabs: $('#viewTabs'),
    techPane: $('#techPane'),
    talkPane: $('#talkPane'),
    srvPane: $('#srvPane'),
    srvBar: $('#srvBar'),
    srvDot: $('#srvDot'),
    srvState: $('#srvState'),
    btnSrvSave: $('#btnSrvSave'),
    btnSrvClear: $('#btnSrvClear'),
    logwrap: $('.logwrap'),
    logSearch: $('#logSearch'),
    autoScroll: $('#autoScroll'),
    filters: $('#filters'),
    logfoot: $('.logfoot'),

    btnExportJson: $('#btnExportJson'),
    btnExportCsv: $('#btnExportCsv'),
    btnClear: $('#btnClear'),

    kTurn: $('#kTurn'),
    kE2E: $('#kE2E'),
    kAudio: $('#kAudio'),
    kErr: $('#kErr'),
    emoBars: $('#emoBars'),
    statsHint: $('#statsHint'),
    btnResetStats: $('#btnResetStats'),

    toast: $('#toast'),
  };

  /* ================= lưu trữ ================= */
  const LS_KEY = 'robot-ai-log-v1';
  const DEFAULT_URL = 'ws://' + (location.hostname || 'localhost') + ':8765';

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch { saved = {}; }

  const S = {
    entries: Array.isArray(saved.entries) ? saved.entries : [],
    turns: Array.isArray(saved.turns) ? saved.turns : [],
    errors: Number(saved.errors) || 0,
    turnSeq: Number(saved.turnSeq) || 0,
    rx: 0,
    tx: 0,
    busy: false,
    turn: null,
    view: 'tech',
    filter: 'all',
    query: '',
    faceState: 'IDLE',
    serverLines: [],
    srvStatus: 'connecting',
    srvNote: '',
    srvError: '',
  };
  const settings = Object.assign(
    { volume: 70, autoRe: true, autoScroll: true, url: '' },
    saved.settings || {},
  );

  let saveTimer = 0;
  function save(immediate) {
    clearTimeout(saveTimer);
    const write = () => {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify({
          v: 1,
          entries: S.entries.slice(-600),
          turns: S.turns.slice(-100),
          errors: S.errors,
          turnSeq: S.turnSeq,
          settings,
        }));
      } catch { /* quota — bỏ qua */ }
    };
    if (immediate) write();
    else saveTimer = setTimeout(write, 500);
  }
  on(window, 'beforeunload', () => save(true));

  /* ================= log ================= */
  let logSeq = 0;
  for (const e of S.entries) logSeq = Math.max(logSeq, Number(e.id) || 0);
  function log(entry, opts) {
    const e = Object.assign({ id: ++logSeq, t: Date.now() }, entry);
    S.entries.push(e);
    if (S.entries.length > 1500) S.entries.splice(0, S.entries.length - 1500);
    if (e.dir === 'err') S.errors++;
    if (!opts || !opts.quiet) scheduleRender();
    save();
    return e;
  }
  function toast(msg) {
    try { dom.toast.show(msg); } catch { /* chưa upgrade */ }
  }

  /* ================= mặt robot ================= */
  const face = new FaceView(dom.face, (window.FACE_PARAMS && window.FACE_PARAMS.params) || {});
  face.start();
  if (!window.FACE_PARAMS || !window.FACE_PARAMS.params) {
    log({ dir: 'err', kind: 'params', text: 'Không thấy assets/face-params.js — mặt robot sẽ trống.' });
  }

  function setEmotion(emo) {
    if (!EMO.includes(emo)) emo = 'neutral';
    face.setEmotion(emo);
    dom.emoName.textContent = emo;
    dom.emoVi.textContent = EMO_VI[emo] || '';
    $$('#pad button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.emo === emo)));
  }
  function setFaceState(s) {
    S.faceState = s;
    face.setState(s);
    dom.faceState.textContent = STATE_VI[s] || s;
    dom.faceState.dataset.s = s;
  }
  function setMicUI(v) {
    v = Math.max(0, Math.round(v || 0));
    dom.micFill.style.width = Math.min(100, (v / 8000) * 100) + '%';
    dom.micVal.textContent = String(v);
  }
  function buildPad() {
    dom.pad.innerHTML = EMO.map((e) => (
      `<button type="button" data-emo="${e}" title="${esc(EMO_VI[e] || '')}">${e}</button>`
    )).join('');
    on(dom.pad, 'click', (ev) => {
      const b = ev.target.closest('button[data-emo]');
      if (!b) return;
      setEmotion(b.dataset.emo);
      log({ dir: 'sys', kind: 'face', text: 'Xem trước cảm xúc: ' + b.dataset.emo });
    });
  }

  /* ================= websocket ================= */
  const link = { ws: null, open: false, url: '', manual: false, retries: 0, timer: 0, errLogged: false };
  const ENC = new TextEncoder();

  function setConn(kind, text) {
    dom.connDot.className = 'dot ' + kind;
    dom.liveDot.className = 'dot ' + kind;
    dom.connText.textContent = text;
    const map = { on: 'Đã kết nối', wait: 'Đang kết nối…', off: 'Mất kết nối', err: 'Lỗi kết nối', idle: 'Chưa kết nối' };
    dom.liveText.textContent = map[kind] || text;
  }
  function syncLiveSub() {
    dom.liveSub.textContent = (dom.wsUrl.value || DEFAULT_URL).trim();
  }
  function updateBytes() {
    dom.rxBytes.textContent = fmtBytes(S.rx);
    dom.txBytes.textContent = fmtBytes(S.tx);
  }

  function doConnect(url, retry) {
    url = String(url || dom.wsUrl.value || '').trim();
    if (!url) { toast('Nhập URL WebSocket'); return; }
    if (!/^wss?:\/\//i.test(url)) { toast('URL phải bắt đầu bằng ws:// hoặc wss://'); return; }

    settings.url = url;
    save();
    link.manual = false;
    clearTimeout(link.timer);
    if (link.ws) {
      try { link.ws.onclose = null; link.ws.close(); } catch { /* ignore */ }
      link.ws = null;
      link.open = false;
    }

    let ws;
    try { ws = new WebSocket(url); }
    catch (e) { setConn('err', 'URL không hợp lệ'); log({ dir: 'err', kind: 'ws', text: 'Không mở được WebSocket: ' + e.message }); return; }

    link.ws = ws;
    link.url = url;
    if (!retry) link.errLogged = false;
    setConn('wait', retry ? `Đang kết nối lại (lần ${link.retries})…` : 'Đang kết nối…');
    syncLiveSub();
    if (!retry) log({ dir: 'sys', kind: 'ws', text: 'Mở ' + url });

    const t0 = performance.now();
    let opened = false;
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
      opened = true;
      link.open = true;
      link.retries = 0;
      const ms = Math.round(performance.now() - t0);
      setConn('on', `Đã kết nối · ${ms} ms`);
      log({ dir: 'sys', kind: 'ws', text: 'Đã kết nối ' + url, meta: ms + ' ms' });
      dom.btnConnect.textContent = 'Ngắt kết nối';
      dom.linkHint.textContent = 'Đang nói chuyện với server thật. Thu mic hoặc nạp WAV để gửi một lượt.';
      dom.btnConnect.done?.(1.2);
      updateControls();
      toast('Đã kết nối Server_AI.py');
    };

    ws.onerror = () => {
      if (link.errLogged) return;
      link.errLogged = true;
      log({ dir: 'err', kind: 'ws', text: `Không kết nối được ${url} — server đã chạy chưa? Đúng cổng 8765 chưa?` });
      setConn('err', 'Lỗi kết nối');
    };

    ws.onclose = (ev) => {
      if (link.ws !== ws) return;
      link.ws = null;
      link.open = false;
      dom.btnConnect.textContent = 'Kết nối';
      abortTurn('Mất kết nối WebSocket');

      if (link.manual) {
        setConn('idle', 'Đã ngắt kết nối');
        log({ dir: 'sys', kind: 'ws', text: 'Đã đóng kết nối' });
        updateControls();
        return;
      }

      setConn('off', 'Mất kết nối' + (ev.code ? ` (${ev.code})` : ''));
      if (opened || link.retries === 0) {
        log({ dir: 'sys', kind: 'ws', text: 'Mất kết nối' + (ev.code ? ` (${ev.code})` : '') });
      }
      updateControls();

      if (settings.autoRe && dom.autoRe.checked) {
        link.retries++;
        dom.linkHint.textContent = `Mất kết nối. Thử lại sau 3 giây (lần ${link.retries})…`;
        link.timer = setTimeout(() => { if (!link.open) doConnect(link.url, true); }, 3000);
      } else {
        dom.linkHint.textContent = 'Đã mất kết nối. Bấm Kết nối để thử lại.';
      }
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') onServerText(ev.data);
      else if (ev.data instanceof ArrayBuffer) onServerBinary(ev.data);
      else if (ev.data && typeof ev.data.arrayBuffer === 'function') {
        ev.data.arrayBuffer().then(onServerBinary).catch(() => {});
      }
    };
  }

  function disconnect() {
    link.manual = true;
    clearTimeout(link.timer);
    const ws = link.ws;
    link.ws = null;
    link.open = false;
    if (ws) { try { ws.close(1000, 'bye'); } catch { /* ignore */ } }
    abortTurn('Người dùng ngắt kết nối');
    setConn('idle', 'Chưa kết nối');
    dom.btnConnect.textContent = 'Kết nối';
    dom.linkHint.textContent = 'Đã ngắt. Bấm Kết nối để mở lại WebSocket.';
    log({ dir: 'sys', kind: 'ws', text: 'Ngắt kết nối theo người dùng' });
    updateControls();
  }

  function wsSend(data) {
    if (!link.ws || link.ws.readyState !== 1) return false;
    try {
      link.ws.send(data);
      S.tx += typeof data === 'string' ? ENC.encode(data).byteLength : (data.byteLength || 0);
      updateBytes();
      return true;
    } catch (e) {
      log({ dir: 'err', kind: 'ws', text: 'Gửi thất bại: ' + e.message });
      return false;
    }
  }

  /* ================= lượt nói ================= */
  let watchdog = 0;
  let lastPcm = null;

  function pipeline(v) {
    const el = dom.pipeline;
    if (!el) return;
    if (!v) { el.reset(); return; }
    if (el.done) el.reset();
    el.set(v);
  }

  function beginTurn(source, meta) {
    if (S.busy) { toast('Đang chờ server trả lời…'); return null; }
    S.busy = true;
    const t = {
      id: ++S.turnSeq,
      t0: performance.now(),
      wall: Date.now(),
      source,
      chunks: [],
      audioBytes: 0,
      bytesOut: (meta && meta.bytes) || 0,
      dur: (meta && meta.dur) || 0,
      rms: (meta && meta.rms) || 0,
      name: (meta && meta.name) || '',
      json: null,
      ms: 0,
    };
    S.turn = t;
    dom.turnMs.textContent = '—';
    dom.turnAudio.textContent = '—';
    pipeline(0.05);
    updateControls();
    return t;
  }

  function armWatchdog(ms) {
    clearTimeout(watchdog);
    const limit = ms || 35000;
    watchdog = setTimeout(() => {
      if (!S.turn) return;
      log({ dir: 'err', kind: 'timeout', text: `Không nhận được "DONE" sau ${Math.round(limit / 1000)} s` });
      abortTurn('Hết thời gian chờ');
      toast('Server không trả lời — xem terminal của Server_AI.py');
    }, limit);
  }

  function abortTurn(reason) {
    clearTimeout(watchdog);
    watchdog = 0;
    if (S.turn) log({ dir: 'err', kind: 'abort', text: reason + ' (lượt #' + S.turn.id + ')' });
    S.turn = null;
    S.busy = false;
    if (mic.rec) stopMic();
    setFaceState('IDLE');
    pipeline(0);
    updateControls();
  }

  function sendPcm(pcm, source, extra) {
    if (!link.open) { toast('Kết nối server trước đã'); return; }
    if (!pcm || !pcm.length) { toast('Không có mẫu âm thanh'); return; }
    if (S.busy) { toast('Đang chờ server trả lời…'); return; }

    const rms = pcmRms(pcm);
    const dur = pcm.length / 16000;
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

    log({ dir: 'out', kind: 'pcm', text: `PCM ${pcm.length} mẫu · ${dur.toFixed(2)} s · RMS ${Math.round(rms)}`, meta: source, bytes: bytes.byteLength, rms: Math.round(rms) });
    if (rms < 200) {
      log({ dir: 'err', kind: 'pcm', text: `RMS ${Math.round(rms)} < 200 — server sẽ coi là im lặng và trả neutral` });
    }

    const t = beginTurn(source, { bytes: bytes.byteLength, dur, rms, name: extra && extra.name });
    if (!t) return;

    for (let off = 0; off < bytes.byteLength; off += 4096) {
      if (!wsSend(bytes.subarray(off, off + 4096))) { abortTurn('Gửi PCM thất bại'); return; }
    }
    if (!wsSend('END')) { abortTurn('Gửi END thất bại'); return; }

    log({ dir: 'out', kind: 'end', text: '"END"', meta: fmtBytes(bytes.byteLength) });
    setFaceState('THINK');
    pipeline(0.34);
    armWatchdog();
  }

  function onServerText(raw) {
    if (raw === 'DONE') { finishTurn(); return; }

    if (raw.charAt(0) === '{') {
      let data;
      try { data = JSON.parse(raw); }
      catch { log({ dir: 'err', kind: 'json', text: 'JSON hỏng: ' + raw }); return; }
      const t = S.turn;
      const emoRaw = String(data.emotion == null ? '' : data.emotion).trim();
      const text = String(data.text == null ? '' : data.text);
      if (t) {
        t.json = { emotion: emoRaw, text };
        t.ms = Math.round(performance.now() - t.t0);
        dom.turnMs.textContent = t.ms + ' ms';
      }
      log({ dir: 'in', kind: 'json', text: raw, emotion: emoRaw, meta: t ? `+${t.ms} ms` : '' });

      if (emoRaw && !EMO.includes(emoRaw)) {
        log({ dir: 'err', kind: 'emotion', text: `Nhãn lạ "${emoRaw}" — mặt robot dùng neutral` });
      }
      setEmotion(EMO.includes(emoRaw) ? emoRaw : 'neutral');
      setFaceState(text ? 'SPEAK' : 'IDLE');
      pipeline(0.78);
      return;
    }

    log({ dir: 'in', kind: 'text', text: raw });
  }

  function onServerBinary(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    S.rx += u8.byteLength;
    updateBytes();

    const t = S.turn;
    if (!t) { log({ dir: 'in', kind: 'pcm', text: fmtBytes(u8.byteLength) + ' ngoài lượt' }); return; }
    t.chunks.push(u8);
    t.audioBytes += u8.byteLength;
    dom.turnAudio.textContent = fmtBytes(t.audioBytes);
    pipeline(0.92);
  }

  function mergeChunks(chunks) {
    if (!chunks || !chunks.length) return null;
    let n = 0;
    for (const c of chunks) n += c.byteLength;
    const out = new Uint8Array(n);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    const even = n - (n % 2);
    return even ? new Int16Array(out.buffer, 0, even / 2) : null;
  }

  function finishTurn() {
    clearTimeout(watchdog);
    watchdog = 0;
    const t = S.turn;
    if (!t) { log({ dir: 'in', kind: 'done', text: '"DONE" (ngoài lượt)' }); return; }

    S.turn = null;
    S.busy = false;
    t.totalMs = Math.round(performance.now() - t.t0);
    t.ttsMs = Math.max(0, t.totalMs - (t.ms || 0));

    const pcm = mergeChunks(t.chunks);
    log({ dir: 'in', kind: 'done', text: '"DONE"', meta: `${t.totalMs} ms${t.audioBytes ? ' · ' + fmtBytes(t.audioBytes) : ''}` });
    dom.turnAudio.textContent = t.audioBytes ? fmtBytes(t.audioBytes) : '0 B';

    if (t.source !== 'ping') {
      S.turns.push({
        id: t.id,
        at: Date.now(),
        source: t.source,
        name: t.name,
        text: (t.json && t.json.text) || '',
        emotion: (t.json && t.json.emotion) || '',
        ms: t.ms || 0,
        totalMs: t.totalMs,
        ttsMs: t.ttsMs,
        audioBytes: t.audioBytes,
        bytesOut: t.bytesOut,
        dur: t.dur,
        rms: t.rms,
        rating: 0,
      });
      if (S.turns.length > 150) S.turns.splice(0, S.turns.length - 150);
    }

    if (pcm && pcm.length) {
      lastPcm = pcm;
      drawWave(pcm);
      playPcm(pcm);
      setFaceState('SPEAK');
      const dur = pcm.length / 16000;
      setTimeout(() => { if (!S.turn) setFaceState('IDLE'); }, Math.min(60000, dur * 1000 + 140));
    } else {
      setFaceState('IDLE');
    }

    pipeline(1);
    if (t.json && t.json.text) dom.btnMic.done?.(1.1);
    updateControls();
    scheduleRender();
    save();
  }

  function sendPing() {
    if (!link.open) { toast('Chưa kết nối'); return; }
    if (S.busy) { toast('Đang chờ server trả lời…'); return; }
    if (!beginTurn('ping', {})) return;
    log({ dir: 'out', kind: 'ping', text: '"END" rỗng · đo vòng phản hồi' });
    if (!wsSend('END')) { abortTurn('Gửi ping thất bại'); return; }
    setFaceState('THINK');
    pipeline(0.4);
    armWatchdog(15000);
  }

  /* ================= âm thanh ================= */
  let actx = null;
  function audioCtx() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('Trình duyệt không có AudioContext');
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }

  function pcmRms(pcm) {
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    return pcm.length ? Math.sqrt(sum / pcm.length) : 0;
  }

  function playPcm(int16) {
    if (!int16 || !int16.length) return;
    if (!settings.volume) return;
    try {
      const ctx = audioCtx();
      const buf = ctx.createBuffer(1, int16.length, 16000);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < int16.length; i++) ch[i] = int16[i] / 32768;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = clamp(settings.volume, 0, 100) / 100;
      src.connect(gain).connect(ctx.destination);
      src.start();
      log({ dir: 'sys', kind: 'play', text: `Phát ${(int16.length / 16000).toFixed(2)} s PCM (${settings.volume}%)` });
    } catch (e) {
      log({ dir: 'err', kind: 'play', text: 'Không phát được audio: ' + e.message });
    }
  }

  async function blobToPcm(blob) {
    const ctx = audioCtx();
    const ab = await blob.arrayBuffer();
    let dec;
    try { dec = await ctx.decodeAudioData(ab); }
    catch (e) { throw new Error('decode: ' + (e.message || 'không hỗ trợ định dạng')); }

    const RATE = 16000;
    let data;
    if (dec.numberOfChannels === 1 && Math.abs(dec.sampleRate - RATE) < 1) {
      data = dec.getChannelData(0);
    } else {
      const len = Math.max(1, Math.ceil(dec.duration * RATE));
      const off = new OfflineAudioContext(1, len, RATE);
      const src = off.createBufferSource();
      src.buffer = dec;
      src.connect(off.destination);
      src.start(0);
      const rendered = await off.startRendering();
      data = rendered.getChannelData(0);
    }

    const pcm = new Int16Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const v = clamp(data[i], -1, 1);
      pcm[i] = Math.round(v * 32767);
    }
    return pcm;
  }

  function makeTone(sec = 1) {
    const RATE = 16000;
    const n = Math.round(sec * RATE);
    const pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const env = Math.min(1, t / 0.04) * Math.min(1, (sec - t) / 0.12);
      const v = (Math.sin(2 * Math.PI * 440 * t) * 0.55
        + Math.sin(2 * Math.PI * 660 * t) * 0.3
        + (Math.random() * 2 - 1) * 0.05) * 9000 * Math.max(0, env);
      pcm[i] = clamp(Math.round(v), -32768, 32767);
    }
    return pcm;
  }

  /* ---------------- thu mic ---------------- */
  const mic = { rec: null, stream: null, chunks: [], analyser: null, src: null, raf: 0, timer: 0, t0: 0, stopping: false };

  const MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  function pickMime() {
    if (!window.MediaRecorder) return '';
    for (const m of MIMES) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
    }
    return '';
  }

  function micLoop() {
    if (!mic.analyser || !mic.rec) return;
    const buf = new Uint8Array(mic.analyser.fftSize);
    const tick = () => {
      if (!mic.analyser || !mic.rec) return;
      mic.analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const lvl = Math.min(32767, Math.round(rms * 32767));
      setMicUI(lvl);
      face.setMic(Math.min(8, Math.round(rms * 34)));
      dom.recTime.textContent = ((performance.now() - mic.t0) / 1000).toFixed(1) + ' s';
      mic.raf = requestAnimationFrame(tick);
    };
    mic.raf = requestAnimationFrame(tick);
  }

  async function startMic() {
    if (!link.open) { toast('Kết nối server trước đã'); return; }
    if (S.busy) { toast('Đang chờ server trả lời…'); return; }
    if (mic.rec) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('Trình duyệt không hỗ trợ mic');
      return;
    }

    try { audioCtx(); } catch { /* sẽ báo khi phát */ }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      log({ dir: 'err', kind: 'mic', text: 'Không mở được mic: ' + e.message + ' — cần localhost hoặc HTTPS' });
      toast('Không mở được mic');
      return;
    }

    if (S.busy) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
      toast('Đang chờ server trả lời…');
      return;
    }

    mic.stream = stream;
    mic.chunks = [];
    mic.stopping = false;

    let rec;
    try {
      const mime = pickMime();
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
      log({ dir: 'err', kind: 'mic', text: 'Không tạo được MediaRecorder: ' + e.message });
      toast('Không ghi âm được');
      return;
    }

    mic.rec = rec;
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) mic.chunks.push(ev.data); };
    rec.onstop = () => onMicStop();

    try { rec.start(100); }
    catch (e) {
      cleanupMic();
      log({ dir: 'err', kind: 'mic', text: 'Không bắt đầu ghi: ' + e.message });
      return;
    }

    mic.t0 = performance.now();
    try {
      const ctx = audioCtx();
      mic.analyser = ctx.createAnalyser();
      mic.analyser.fftSize = 1024;
      mic.src = ctx.createMediaStreamSource(stream);
      mic.src.connect(mic.analyser);
      micLoop();
    } catch (e) {
      log({ dir: 'err', kind: 'mic', text: 'Không đo được mức âm thanh: ' + e.message });
    }

    mic.timer = setTimeout(() => {
      if (!mic.rec) return;
      log({ dir: 'sys', kind: 'mic', text: 'Đạt 12 s — tự dừng và gửi' });
      stopMic();
    }, 12000);

    dom.recTime.textContent = '0.0 s';
    setFaceState('LISTEN');
    setMicUI(0);
    log({ dir: 'out', kind: 'mic', text: 'Bắt đầu thu mic (tối đa 12 s)' });
    updateControls();
  }

  function stopMic() {
    if (!mic.rec || mic.stopping) return;
    mic.stopping = true;
    clearTimeout(mic.timer);
    try { mic.rec.stop(); }
    catch { mic.stopping = false; }
    updateControls();
  }

  function cleanupMic() {
    cancelAnimationFrame(mic.raf);
    mic.raf = 0;
    clearTimeout(mic.timer);
    mic.timer = 0;
    if (mic.src) { try { mic.src.disconnect(); } catch { /* ignore */ } mic.src = null; }
    if (mic.stream) {
      mic.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
      mic.stream = null;
    }
    mic.analyser = null;
    mic.rec = null;
    mic.chunks = [];
    mic.stopping = false;
    face.setMic(0);
    setMicUI(0);
    dom.btnMic.textContent = 'Thu mic';
    updateControls();
  }

  async function onMicStop() {
    const rec = mic.rec;
    const type = (rec && rec.mimeType) || 'audio/webm';
    const dur = (performance.now() - mic.t0) / 1000;
    const blob = new Blob(mic.chunks, { type });
    cleanupMic();

    log({ dir: 'out', kind: 'mic', text: `Thu xong ${dur.toFixed(1)} s · ${fmtBytes(blob.size)}`, meta: type.replace('audio/', '') });
    if (blob.size < 900) {
      log({ dir: 'err', kind: 'mic', text: 'Bản thu quá ngắn — không gửi' });
      return;
    }
    if (!link.open) {
      log({ dir: 'err', kind: 'mic', text: 'Mất kết nối trước khi gửi' });
      return;
    }

    try {
      log({ dir: 'sys', kind: 'pcm', text: 'Chuyển sang PCM 16 kHz một kênh…' });
      const pcm = await blobToPcm(blob);
      sendPcm(pcm, 'mic', {});
    } catch (e) {
      log({ dir: 'err', kind: 'mic', text: 'Không chuyển được audio: ' + e.message });
      toast('Không giải mã được bản thu');
    }
  }

  async function sendFile(file) {
    if (!file) return;
    if (!link.open) { toast('Kết nối server trước đã'); return; }
    if (S.busy) { toast('Đang chờ server trả lời…'); return; }
    if (!/^audio\//.test(file.type) && !/\.(wav|mp3|m4a|ogg|oga|webm|flac|aac)$/i.test(file.name)) {
      toast('Không phải file âm thanh');
      return;
    }

    log({ dir: 'out', kind: 'file', text: `Nạp ${file.name} · ${fmtBytes(file.size)}`, meta: file.type || 'audio' });
    try {
      const pcm = await blobToPcm(file);
      sendPcm(pcm, 'wav', { name: file.name });
    } catch (e) {
      log({ dir: 'err', kind: 'file', text: 'Không giải mã được ' + file.name + ': ' + e.message });
      toast('Không giải mã được file');
    }
  }

  /* ---------------- waveform ---------------- */
  function drawWave(pcm) {
    const cv = dom.wave;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(80, cv.clientWidth || 300);
    const h = 64;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(157,151,200,.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5);
    ctx.lineTo(w, h / 2 + 0.5);
    ctx.stroke();

    if (!pcm || !pcm.length) {
      dom.waveHint.textContent = 'audio server trả về';
      return;
    }

    const bars = Math.max(24, Math.floor(w / 3));
    const step = Math.max(1, Math.floor(pcm.length / bars));
    const bw = w / bars;
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#8f8df7');
    grad.addColorStop(1, '#ff5fa8');
    ctx.fillStyle = grad;

    for (let i = 0; i < bars; i++) {
      let peak = 0;
      const start = i * step;
      for (let j = 0; j < step && start + j < pcm.length; j++) {
        peak = Math.max(peak, Math.abs(pcm[start + j]) / 32768);
      }
      const bh = Math.max(1.5, peak * (h - 12));
      ctx.fillRect(i * bw + 1, (h - bh) / 2, Math.max(1.5, bw - 2), bh);
    }
    dom.waveHint.textContent = `audio server trả về · ${(pcm.length / 16000).toFixed(2)} s`;
  }
  on(window, 'resize', () => { if (lastPcm) drawWave(lastPcm); });

  /* ================= render ================= */
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; renderAll(); });
  }
  function scrollBottom() {
    if (!settings.autoScroll) return;
    dom.logwrap.scrollTop = dom.logwrap.scrollHeight;
  }

  function filteredEntries() {
    const q = stripVi(S.query.trim());
    return S.entries.filter((e) => {
      if (S.filter === 'err' && e.dir !== 'err') return false;
      if (S.filter === 'turn' && !['pcm', 'end', 'json', 'done', 'ping', 'file', 'mic', 'play'].includes(e.kind)) return false;
      if (S.filter === 'audio' && !['pcm', 'file', 'mic', 'play', 'done', 'tone'].includes(e.kind)) return false;
      if (S.filter === 'sys' && !['ws', 'face', 'params', 'rate', 'play', 'mic'].includes(e.kind)) return false;
      if (q) {
        const hay = stripVi([e.kind, e.text, e.emotion, e.meta, e.dir].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderTech() {
    const list = filteredEntries().slice(-420);
    if (!list.length) {
      dom.techPane.innerHTML = `<p class="empty"><span>${S.entries.length
        ? 'Không có dòng nào khớp bộ lọc.'
        : 'Chưa có gì trong log. Bấm <b>Kết nối</b>, rồi <b>Thu mic</b> hoặc nạp một file WAV để gửi lượt đầu tiên.'}</span></p>`;
      return;
    }
    dom.techPane.innerHTML = list.map((e) => {
      const dir = e.dir === 'in' ? 'in' : e.dir === 'out' ? 'out' : e.dir === 'err' ? 'err' : 'sys';
      const tag = dir === 'in' ? 'RX' : dir === 'out' ? 'TX' : dir === 'err' ? 'ERR' : 'SYS';
      const msg = e.kind === 'json' ? `<code>${esc(e.text)}</code>` : esc(e.text);
      return `<div class="lrow ${dir}">`
        + `<time>${fmtClock(e.t)}</time>`
        + `<span class="tag ${dir}">${tag}</span>`
        + `<span class="kind">${esc(e.kind || '')}</span>`
        + `<span class="msg">${msg}</span>`
        + (e.meta ? `<span class="meta">${esc(e.meta)}</span>` : '')
        + '</div>';
    }).join('');
  }

  function renderTalk() {
    const turns = S.turns;
    if (!turns.length) {
      dom.talkPane.innerHTML = '<p class="empty"><span>Chưa có lượt nào. Hội thoại chỉ hiện khi server thật trả JSON có <code>text</code>.</span></p>';
      return;
    }

    dom.talkPane.innerHTML = turns.map((t, i) => {
      const last = i === turns.length - 1;
      const srcLabel = { mic: 'Bạn · mic', wav: 'Bạn · file', tone: 'Bạn · sine' }[t.source] || 'Bạn';
      const who = srcLabel + (t.dur ? ' · ' + t.dur.toFixed(1) + ' s' : '');
      const userTxt = t.name
        ? `(${t.name} · ${fmtBytes(t.bytesOut || 0)})`
        : t.source === 'tone'
          ? `(sine · ${(t.dur || 0).toFixed(2)} s · ${fmtBytes(t.bytesOut || 0)} PCM)`
          : `(${(t.dur || 0).toFixed(2)} s · ${fmtBytes(t.bytesOut || 0)} PCM)`;
      const emo = t.emotion || '—';
      const rating = last
        ? '<sakuga-rating class="rate" label="Chấm câu trả lời"></sakuga-rating>'
        : (t.rating ? `<span class="meta">đã chấm ${t.rating}/5</span>` : '');
      return `<article class="turn">
        <div class="who">${esc(who)}</div>
        <div class="bubble me"><p class="txt">${esc(userTxt)}</p></div>
        <div class="who" style="margin-top:8px">Robot · <em class="emoTag">${esc(emo)}</em></div>
        <div class="bubble bot${t.text ? '' : ' none'}"><p class="txt">${esc(t.text || '(không có chữ)')}</p></div>
        <div class="turnFoot">
          <span class="meta">${t.ms || 0} ms phản hồi · ${t.totalMs || 0} ms tổng · ${fmtBytes(t.audioBytes || 0)} audio</span>
          ${rating}
        </div>
      </article>`;
    }).join('');

    const r = dom.talkPane.querySelector('sakuga-rating');
    if (r) {
      const last = turns[turns.length - 1];
      r.value = last.rating || 0;
      on(r, 'change', () => {
        last.rating = r.value;
        S.entries.push({ id: ++logSeq, t: Date.now(), dir: 'sys', kind: 'rate', text: `Chấm lượt #${last.id}: ${last.rating}/5` });
        renderStats();
        save();
      });
    }
  }

  function srvLineClass(line) {
    if (/^\s*Bạn:/.test(line)) return 'me';
    if (/^\s*Robot \[Gốc:/.test(line)) return 'bot';
    if (/^\s*mức âm thanh:/.test(line)) return 'meta';
    if (/^\[cầu\]/.test(line)) return 'bridge';
    if (/(Traceback|Error|Exception|lỗi|LỖI)/.test(line)) return 'err';
    return 'sys';
  }

  function srvEmptyText() {
    switch (S.srvStatus) {
      case 'running': return 'Đang chờ log từ Server_AI.py… Hãy nói vào robot hoặc gửi một lượt từ website. Cầu log chạy độc lập với WebSocket.';
      case 'starting': return 'Đang khởi động Server_AI.py…';
      case 'external': return 'Server_AI.py đang chạy ngoài cầu log. Tắt server cũ và website cũ, rồi chạy start_all.bat để xem log trực tiếp.';
      case 'off': return 'Chưa bật cầu log. Chạy start_all.bat (hoặc python serve.py --with-server) để xem log server.';
      case 'stopped': return 'Server_AI.py đã dừng. Nhấn Ctrl+C ở cửa sổ start_all rồi chạy lại.';
      case 'error': return 'Cầu log lỗi. Kiểm tra cửa sổ start_all.bat.';
      default: return 'Đang nối cầu log…';
    }
  }

  function renderSrv() {
    const q = stripVi(S.query.trim());
    const lines = S.serverLines.filter((line) => !q || stripVi(line).includes(q));
    const head = S.srvError ? `<div class="srvline err">${esc(S.srvError)}</div>` : '';
    if (!lines.length) {
      dom.srvPane.innerHTML = head + (S.srvError ? '' : `<p class="empty"><span>${esc(srvEmptyText())}</span></p>`);
      return;
    }
    dom.srvPane.innerHTML = head + lines.map((line) => (
      `<div class="srvline ${srvLineClass(line)}">${esc(line)}</div>`
    )).join('');
  }

  const SRV_STATE = {
    connecting: ['wait', 'Đang nối cầu log…'],
    starting: ['wait', 'Đang chạy Server_AI.py…'],
    running: ['on', 'Server_AI.py · đang chạy'],
    external: ['off', 'Server ngoài · không đọc được stdout'],
    off: ['off', 'Chưa bật cầu log'],
    stopped: ['err', 'Server_AI.py đã dừng'],
    error: ['err', 'Cầu log lỗi'],
  };

  function setSrvState(status, note) {
    if (status) S.srvStatus = status;
    if (typeof note === 'string') S.srvNote = note;
    const [dot, label] = SRV_STATE[S.srvStatus] || ['idle', 'Cầu log'];
    if (dom.srvDot) dom.srvDot.className = 'dot ' + dot;
    if (dom.srvState) {
      dom.srvState.textContent = label;
      dom.srvState.title = S.srvNote || '';
    }
    scheduleRender();
  }

  function initSrvStream() {
    if (!('EventSource' in window)) {
      S.srvError = 'Trình duyệt không hỗ trợ EventSource — không xem được log server.';
      setSrvState('error', S.srvNote);
      return;
    }
    let es;
    try {
      es = new EventSource('/api/server-log/stream');
    } catch (e) {
      S.srvError = 'Không mở được cầu log: ' + e.message;
      setSrvState('error', S.srvNote);
      return;
    }
    es.addEventListener('status', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        setSrvState(d.status, d.note);
      } catch { /* bỏ qua frame hỏng */ }
    });
    es.addEventListener('history', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        S.serverLines = Array.isArray(d.lines) ? d.lines.slice(-2000) : [];
      } catch {
        S.serverLines = [];
      }
      scheduleRender();
    });
    es.addEventListener('line', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (typeof d.line !== 'string') return;
        S.serverLines.push(d.line);
        if (S.serverLines.length > 2000) S.serverLines.splice(0, S.serverLines.length - 2000);
        scheduleRender();
      } catch { /* bỏ qua frame hỏng */ }
    });
    es.onopen = () => {
      if (S.srvError) {
        S.srvError = '';
        setSrvState('connecting', S.srvNote);
      }
    };
    es.onerror = () => {
      S.srvError = 'Mất kết nối cầu log. Chạy start_all.bat để bật lại.';
      setSrvState('error', S.srvNote);
    };
  }

  function renderStats() {
    const n = S.turns.length;
    const lat = S.turns.map((t) => t.ms).filter((v) => v > 0);
    const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0;
    const audio = S.turns.reduce((a, t) => a + (t.audioBytes || 0), 0);

    dom.kTurn.textContent = String(n);
    dom.kE2E.textContent = avg ? avg + ' ms' : '—';
    dom.kAudio.textContent = fmtBytes(audio);
    dom.kErr.textContent = String(S.errors);

    const counts = new Map();
    for (const t of S.turns) {
      if (!t.emotion) continue;
      counts.set(t.emotion, (counts.get(t.emotion) || 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (!top.length) {
      dom.emoBars.innerHTML = '<p class="barEmpty">Chưa có cảm xúc nào.</p>';
    } else {
      const max = top[0][1];
      dom.emoBars.innerHTML = top.map(([emo, c]) => (
        `<div class="barrow"><span class="lab" title="${esc(EMO_VI[emo] || '')}">${esc(emo)}</span>`
        + `<span class="bar"><i style="width:${Math.max(4, (c / max) * 100)}%"></i></span>`
        + `<span class="num">${c}</span></div>`
      )).join('');
    }

    dom.statsHint.textContent = n
      ? `Lượt cuối ${fmtClock(S.turns[n - 1].at)} · ${S.turns[n - 1].ms} ms`
      : 'Chưa có lượt nào.';
  }

  function renderAll() {
    if (S.view === 'tech') renderTech();
    else if (S.view === 'talk') renderTalk();
    else renderSrv();
    renderStats();
    updateBytes();
    scrollBottom();
  }

  /* ================= điều khiển UI ================= */
  function updateControls() {
    const open = link.open;
    dom.btnPing.disabled = !open || S.busy;
    dom.btnTone.disabled = !open || S.busy;
    dom.wavLabel.classList.toggle('disabled', !open || S.busy);
    dom.btnMic.disabled = mic.rec ? false : (!open || S.busy);
    if (!mic.rec) dom.btnMic.textContent = 'Thu mic';
  }

  function setFilter(f) {
    S.filter = f;
    $$('#filters .pill').forEach((b) => b.classList.toggle('on', b.dataset.filter === f));
    scheduleRender();
  }

  on(dom.btnConnect, 'click', () => { if (link.open) disconnect(); else doConnect(); });
  on(dom.btnPing, 'click', sendPing);
  on(dom.btnMic, 'click', () => { if (mic.rec) stopMic(); else startMic(); });
  on(dom.btnTone, 'click', () => sendPcm(makeTone(1), 'tone', {}));

  on(dom.wavFile, 'change', (ev) => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (f) sendFile(f);
  });

  on(dom.wsUrl, 'change', () => {
    settings.url = String(dom.wsUrl.value || '').trim();
    syncLiveSub();
    save();
  });
  on(dom.wsUrl, 'keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (dom.wsUrl.blur) dom.wsUrl.blur();
      if (!link.open) doConnect();
    }
  });

  on(dom.autoRe, 'change', () => { settings.autoRe = !!dom.autoRe.checked; save(); });
  on(dom.autoScroll, 'change', () => { settings.autoScroll = !!dom.autoScroll.checked; save(); });
  on(dom.vol, 'change', () => { settings.volume = Math.round(+dom.vol.value || 0); save(); });
  on(dom.vol, 'input', () => { settings.volume = Math.round(+dom.vol.value || 0); });

  on(dom.viewTabs, 'change', (ev) => {
    S.view = (ev.detail && ev.detail.value) || 'tech';
    dom.techPane.hidden = S.view !== 'tech';
    dom.talkPane.hidden = S.view !== 'talk';
    dom.srvPane.hidden = S.view !== 'server';
    dom.srvBar.hidden = S.view !== 'server';
    dom.logfoot.hidden = S.view === 'server';
    scheduleRender();
  });

  on(dom.logSearch, 'input', () => { S.query = String(dom.logSearch.value || ''); scheduleRender(); });
  on(dom.filters, 'click', (ev) => {
    const b = ev.target.closest('button[data-filter]');
    if (b) setFilter(b.dataset.filter);
  });

  $$('[data-face-act]').forEach((b) => on(b, 'click', () => {
    const act = b.dataset.faceAct;
    if (act === 'blink') { face.blink(); log({ dir: 'sys', kind: 'face', text: 'Nháy mắt (xem trước)' }, { quiet: true }); }
    else if (act === 'speak') {
      face.demoSpeak(2400);
      setFaceState('SPEAK');
      log({ dir: 'sys', kind: 'face', text: 'Nói thử 2.4 s (xem trước)' }, { quiet: true });
      setTimeout(() => { if (!S.busy) setFaceState('IDLE'); }, 2500);
    } else if (act === 'sleep') {
      setEmotion('sleepy');
      log({ dir: 'sys', kind: 'face', text: 'Xem trước cảm xúc: sleepy' }, { quiet: true });
    }
  }));

  on(dom.faceFile, 'change', async (ev) => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || !data.params || !data.params.neutral) throw new Error('thiếu .params.neutral');
      face.setParams(data.params);
      setEmotion('neutral');
      log({ dir: 'sys', kind: 'params', text: 'Nạp ' + f.name + ': ' + Object.keys(data.params).length + ' cảm xúc' });
      toast('Đã nạp ' + f.name);
    } catch (e) {
      log({ dir: 'err', kind: 'params', text: 'File không hợp lệ: ' + e.message });
      toast('File không hợp lệ');
    }
  });

  /* kéo–thả file âm thanh */
  const playCard = dom.playCard;
  ['dragenter', 'dragover'].forEach((t) => on(playCard, t, (ev) => {
    ev.preventDefault();
    playCard.classList.add('dropping');
  }));
  ['dragleave', 'dragend'].forEach((t) => on(playCard, t, () => playCard.classList.remove('dropping')));
  on(playCard, 'drop', (ev) => {
    ev.preventDefault();
    playCard.classList.remove('dropping');
    const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (f) sendFile(f);
  });

  on(dom.btnExportJson, 'click', () => {
    const lines = S.entries.map((e) => JSON.stringify({
      time: new Date(e.t).toISOString(),
      dir: e.dir,
      kind: e.kind,
      emotion: e.emotion,
      text: e.text,
      meta: e.meta,
      bytes: e.bytes,
      rms: e.rms,
    }));
    download(`robot-ai-log-${stamp()}.jsonl`, lines.join('\n'), 'application/x-ndjson');
    toast('Đã xuất JSONL (' + lines.length + ' dòng)');
  });

  on(dom.btnExportCsv, 'click', () => {
    const rows = [['time', 'dir', 'kind', 'emotion', 'text', 'meta', 'bytes', 'rms'].join(',')];
    for (const e of S.entries) {
      rows.push([
        new Date(e.t).toISOString(), e.dir, e.kind, e.emotion || '', e.text || '',
        e.meta || '', e.bytes || '', e.rms || '',
      ].map(csvCell).join(','));
    }
    download(`robot-ai-log-${stamp()}.csv`, '\ufeff' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    toast('Đã xuất CSV (' + rows.length + ' dòng)');
  });

  on(dom.btnClear, 'click', () => {
    if (!confirm('Xoá toàn bộ log và hội thoại đã lưu trên máy này?')) return;
    S.entries = [];
    S.turns = [];
    S.errors = 0;
    S.turnSeq = 0;
    logSeq = 0;
    save(true);
    scheduleRender();
    toast('Đã xoá log');
  });

  on(dom.btnSrvClear, 'click', () => {
    S.serverLines = [];
    scheduleRender();
    toast('Đã xoá log server trên màn hình này');
  });

  on(dom.btnSrvSave, 'click', () => {
    if (!S.serverLines.length) {
      toast('Chưa có log server');
      return;
    }
    download(`server-ai-${stamp()}.log`, S.serverLines.join('\n'), 'text/plain;charset=utf-8');
    toast('Đã tải log server (' + S.serverLines.length + ' dòng)');
  });

  on(dom.btnResetStats, 'click', () => {
    S.turns = [];
    S.errors = 0;
    save();
    scheduleRender();
    toast('Đã đặt lại thống kê');
  });

  /* ================= khởi động ================= */
  buildPad();
  dom.wsUrl.value = settings.url || DEFAULT_URL;
  dom.vol.value = settings.volume;
  dom.autoRe.checked = !!settings.autoRe;
  dom.autoScroll.checked = !!settings.autoScroll;
  syncLiveSub();
  setConn('idle', 'Chưa kết nối');
  setEmotion(S.turns.length ? (S.turns[S.turns.length - 1].emotion || 'neutral') : 'neutral');
  setFaceState('IDLE');
  setMicUI(0);
  updateControls();
  updateBytes();
  drawWave(null);
  renderAll();
  initSrvStream();
})();
