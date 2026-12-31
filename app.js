import { Avatar, VISEMES } from './avatar.js';
import { HeadAudio } from './vendor/headaudio/headaudio.min.mjs';

const $ = (s) => document.querySelector(s);
const WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';

// ---------- ustawienia i pamięć błędów (tylko na tym urządzeniu) ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('lt.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('lt.' + k, JSON.stringify(v)); } catch { /* tryb prywatny */ } },
};
const cfg = { target: 'es', support: 'pl', level: 'A2', mode: 'talk', correction: 'normal', explain: 'support', accent: 'auto', captions: true, barge: true, code: '',
  ...store.get('cfg', {}) };
let mistakes = store.get('mistakes', []);

const FIELDS = ['target', 'support', 'level', 'mode', 'correction', 'explain', 'accent'];
for (const f of FIELDS) {
  const el = $('#' + f); el.value = cfg[f];
  el.onchange = () => { cfg[f] = el.value; store.set('cfg', cfg); showLang(); };
}
for (const f of ['captions', 'barge']) {
  const el = $('#' + f); el.checked = cfg[f];
  el.onchange = () => { cfg[f] = el.checked; store.set('cfg', cfg); $('#caps').hidden = !cfg.captions; };
}
$('#caps').hidden = !cfg.captions;
const showLang = () => { $('#lang').textContent = `${$('#target').selectedOptions[0].text} · ${cfg.level}`; };
showLang();

const status = (t, kind = '') => { $('#status').textContent = t; $('#status').dataset.kind = kind; };
const fail = (t) => { $('#error').textContent = t; $('#error').hidden = !t; };

// ---------- awatar ----------
let avatar = null;
try { avatar = await Avatar.load($('#face'), './avatars/avatar-01.json'); }
catch (e) { console.error(e); $('#still').hidden = false; }

let state = 'off';
function setState(s) {
  state = s;
  document.body.dataset.state = s;
  avatar?.setState(s === 'off' || s === 'connecting' ? 'idle' : s);
  status({ off: 'Gotowa do rozmowy', connecting: 'Łączę…', listening: 'Słucham', thinking: 'Myśli…', speaking: 'Mówi' }[s]);
}

// ---------- dźwięk ----------
const audio = {
  out: null, mic: null, stream: null, player: null, meter: null, lips: null, w: new Float32Array(15), dist: null,

  async start(onChunk) {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.mic = new AudioContext({ sampleRate: 16000 });
    this.out = new AudioContext({ sampleRate: 24000, latencyHint: 'interactive' });
    await Promise.all([this.mic.resume(), this.out.resume(),
      this.mic.audioWorklet.addModule('audio-worklets.js'), this.out.audioWorklet.addModule('audio-worklets.js')]);
    const cap = new AudioWorkletNode(this.mic, 'mic-capture', { numberOfOutputs: 0 });
    cap.port.onmessage = (e) => onChunk(e.data);
    this.mic.createMediaStreamSource(this.stream).connect(cap);

    this.player = new AudioWorkletNode(this.out, 'pcm-player', { numberOfInputs: 0, outputChannelCount: [1] });
    // Usta analizują dźwięk o 110 ms wcześniej, niż słyszy go użytkownik, więc nadążają za głosem.
    const delay = this.out.createDelay(1); delay.delayTime.value = .11;
    this.player.connect(delay).connect(this.out.destination);
    this.meter = this.out.createAnalyser(); this.meter.fftSize = 512;
    this.player.connect(this.meter);
    try { await this.startLips(); } catch (e) { console.warn('Ruch ust tylko z głośności', e); this.lips = null; }
  },

  async startLips() {
    await this.out.audioWorklet.addModule('./vendor/headaudio/headworklet.min.mjs');
    const ha = new HeadAudio(this.out, { processorOptions: { visemeEventsEnabled: true } });
    const { model, buffer } = await ha.training.loadModel(new URL('./vendor/headaudio/model-en-mixed.bin', location.href).href);
    this.proto = model.map((m) => m.viseme);
    ha.port.postMessage({ event: 'reset' });
    ha.port.postMessage({ event: 'model', model }, [buffer]);
    this.remap = ha.visemeNames.map((n) => Math.max(0, VISEMES.indexOf(n.replace(/^viseme_/, ''))));
    ha.onviseme = (d) => { if (d.distances) this.dist = d.distances; };
    ha.onended = () => { this.dist = null; };
    this.player.connect(ha); ha.start(); this.lips = ha;
  },

  // wagi 15 kształtów ust + głośność, wołane raz na klatkę
  mouth() {
    if (!this.meter) return;
    const buf = this.buf ??= new Float32Array(512);
    this.meter.getFloatTimeDomainData(buf);
    let s = 0; for (const x of buf) s += x * x;
    const e = Math.min(1, Math.sqrt(s / 512) * 5), w = this.w;
    w.fill(0);
    if (e > .03) {
      if (this.lips && this.dist) {
        const best = new Float32Array(15).fill(Infinity);
        this.proto.forEach((v, i) => { const k = this.remap[v]; if (this.dist[i] < best[k]) best[k] = this.dist[i]; });
        const min = Math.min(...best.subarray(1)); let sum = 0;
        for (let i = 1; i < 15; i++) { w[i] = best[i] === Infinity ? 0 : Math.exp(-(best[i] - min) / .6); sum += w[i]; }
        for (let i = 1; i < 15; i++) w[i] /= sum;
      } else { w[VISEMES.indexOf('E')] = Math.min(1, e * 1.3); }
    } else w[0] = 1;
    avatar?.setMouth(w, e);
  },

  play(b64) {
    const bin = atob(b64), n = bin.length >> 1; if (n < 3) return;
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); f[i] = (v > 32767 ? v - 65536 : v) / 32768; }
    this.player.port.postMessage(f, [f.buffer]);
  },
  flush() { this.player?.port.postMessage('flush'); this.dist = null; },
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.mic?.close(); this.out?.close();
    Object.assign(this, { out: null, mic: null, stream: null, player: null, meter: null, lips: null, dist: null });
    avatar?.setMouth(new Float32Array(15), 0);
  },
};
(function frame() { audio.mouth(); requestAnimationFrame(frame); })();

// ---------- napisy ----------
let turn = { you: '', her: '' }, fresh = true;
function caption(who, text) {
  if (who === 'you' && fresh) { turn = { you: '', her: '' }; fresh = false; }
  turn[who] += text;
  $('#you').textContent = turn.you.trim(); $('#her').textContent = turn.her.trim();
}

// ---------- rozmowa ----------
let ws = null, active = false, ready = false, handle = null, retries = 0, lock = null, muted = false, run = 0, modelTurn = false;
let voiceAt = 0, waiting = false;

function onMic(chunk) {
  let s = 0; for (const x of chunk) s += x * x;
  const rms = Math.sqrt(s / chunk.length), now = performance.now();
  $('#talk').style.setProperty('--lvl', muted ? 0 : Math.min(1, rms * 9).toFixed(2));
  if (rms > .02 && !muted && state !== 'speaking') { voiceAt = now; waiting = true; }
  if (!ready || ws?.readyState !== 1) return;
  // Gdy mikrofon jest wyciszony, nadal wysyłamy ciszę, żeby model poprawnie wykrył koniec wypowiedzi.
  const silent = muted || (!cfg.barge && state === 'speaking');
  const pcm = new Int16Array(chunk.length);
  if (!silent) for (let i = 0; i < chunk.length; i++) pcm[i] = Math.max(-1, Math.min(1, chunk[i])) * 32767;
  const by = new Uint8Array(pcm.buffer); let str = '';
  for (let i = 0; i < by.length; i++) str += String.fromCharCode(by[i]);
  ws.send(JSON.stringify({ realtimeInput: { audio: { data: btoa(str), mimeType: 'audio/pcm;rate=16000' } } }));
}

async function connect() {
  const id = run;
  ready = false;
  const r = await fetch('/api/live-token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...cfg, mistakes: mistakes.filter((m) => m.lang === cfg.target).slice(0, 12), handle }),
  });
  const d = await r.json().catch(() => ({ error: `Serwer odpowiedział błędem ${r.status}.` }));
  if (!active || id !== run) return;
  if (!r.ok) throw Object.assign(new Error(d.error), { code: d.code, http: r.status });

  const sock = new WebSocket(WS + encodeURIComponent(d.token));
  ws = sock; sock.binaryType = 'arraybuffer';
  sock.onopen = () => sock.send(JSON.stringify({ setup: d.setup }));
  sock.onmessage = (e) => {
    if (sock !== ws) return;
    let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)); } catch { return; }
    receive(m);
  };
  sock.onclose = (e) => { if (sock === ws && active) dropped(e); };
}

function receive(m) {
  if (m.setupComplete) {
    ready = true;
    if (!handle) {
      setState('thinking');
      ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: '(The call has just started. Greet the learner in one short sentence and open the conversation.)' }] }], turnComplete: true } }));
    } else setState('listening');
    return;
  }
  if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) handle = m.sessionResumptionUpdate.newHandle;
  if (m.goAway) { swap(); return; }
  if (m.toolCall) {
    ws.send(JSON.stringify({ toolResponse: { functionResponses: (m.toolCall.functionCalls || []).map((c) => {
      if (c.name === 'save_mistake') saveMistake(c.args || {});
      return { id: c.id, name: c.name, response: { result: 'saved' }, scheduling: 'SILENT' };
    }) } }));
  }
  const s = m.serverContent; if (!s) return;
  if (s.interrupted) { audio.flush(); modelTurn = false; if (state !== 'listening') setState('listening'); }
  if (s.inputTranscription?.text) caption('you', s.inputTranscription.text);
  for (const p of s.modelTurn?.parts || []) if (p.inlineData?.data) { modelTurn = true; retries = 0; audio.play(p.inlineData.data); }
  if (s.outputTranscription?.text) caption('her', s.outputTranscription.text);
  if (s.turnComplete) { modelTurn = false; fresh = true; }
}

function onPlayer({ data }) {
  if (data === 'start') {
    setState('speaking');
    if (waiting && voiceAt) {
      const ms = performance.now() - voiceAt + 110;      // od ostatniego głosu ucznia do słyszalnej odpowiedzi
      if (ms < 20000) { $('#lat').textContent = `odpowiedź po ${(ms / 1000).toFixed(1).replace('.', ',')} s`; $('#lat').hidden = false; }
    }
    waiting = false;
  } else if (active && !modelTurn) setState('listening');
}
// uczeń skończył mówić -> nauczycielka kiwa głową i „myśli”
setInterval(() => {
  if (state === 'listening' && waiting && performance.now() - voiceAt > 450 && performance.now() - voiceAt < 900) {
    avatar?.acknowledge(); setState('thinking');
  } else if (state === 'thinking' && voiceAt && performance.now() - voiceAt > 7000) setState('listening');
}, 150);

// planowa wymiana połączenia (Google zamyka je co ok. 10 minut)
function swap() {
  const old = ws; ws = null; ready = false; old?.close();
  connect().catch((e) => dropped(e));
}
function dropped(e) {
  ready = false;
  const why = String(e.reason || e.message || '');
  console.warn('Połączenie przerwane', e.code, why);
  if (e.code === 'access') { askCode(); return; }
  const quota = e.http === 429 || /quota|exhaust|rate.?limit/i.test(why);
  const fatal = ['no_key', 'gemini'].includes(e.code) || [1007, 1008].includes(e.code);
  if (quota) return end('Wyczerpany darmowy limit Gemini. Spróbuj za minutę; jeśli to limit dzienny, jutro.');
  if (fatal || retries >= 3) return end(`Nie udało się połączyć z Gemini.${why ? ' Powód: ' + why : ''}`);
  retries++; setState('connecting');
  const id = run;
  setTimeout(() => { if (active && id === run) connect().catch(dropped); }, 600 * retries);
}
function askCode() {
  end('');
  const c = prompt('Podaj kod dostępu do aplikacji:');
  if (c) { cfg.code = c.trim(); store.set('cfg', cfg); begin(); }
}

async function begin() {
  run++; active = true; handle = null; retries = 0; fresh = true; waiting = false; voiceAt = 0; modelTurn = false; muted = false;
  turn = { you: '', her: '' }; $('#you').textContent = $('#her').textContent = ''; $('#lat').hidden = true;
  fail(''); setState('connecting'); $('#mute').setAttribute('aria-pressed', 'false');
  const id = run;
  try {
    await audio.start(onMic);
    if (!active || id !== run) return audio.stop();
    audio.player.port.onmessage = onPlayer;
  } catch (e) {
    console.error(e);
    return end(e.name === 'NotAllowedError' ? 'Aplikacja nie ma zgody na mikrofon. Włącz ją w ustawieniach strony (ikona przy adresie) i spróbuj ponownie.'
      : e.name === 'NotFoundError' ? 'Nie znaleziono mikrofonu.' : 'Nie udało się uruchomić dźwięku: ' + e.message);
  }
  navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});
  connect().catch(dropped);
}
function end(msg = '') {
  active = false; ready = false; run++;
  const s = ws; ws = null; s?.close();
  audio.stop(); lock?.release().catch(() => {}); lock = null;
  setState('off'); fail(msg);
}

$('#talk').onclick = () => (active ? end() : begin());
$('#mute').onclick = () => { muted = !muted; $('#mute').setAttribute('aria-pressed', String(muted)); };
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !active) return;
  audio.out?.resume(); audio.mic?.resume();
  navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});
});

// ---------- błędy do powtórki ----------
function saveMistake({ said, correct, why }) {
  if (!said || !correct || mistakes.some((m) => m.correct === correct && m.lang === cfg.target)) return;
  mistakes.unshift({ said: String(said), correct: String(correct), why: String(why || ''), lang: cfg.target });
  mistakes = mistakes.slice(0, 200); store.set('mistakes', mistakes); drawMistakes();
}
function drawMistakes() {
  const list = $('#list'); list.replaceChildren();
  $('#count').textContent = mistakes.length || '';
  $('#empty').hidden = mistakes.length > 0;
  for (const m of mistakes) {
    const li = document.createElement('li');
    const s = document.createElement('s'); s.textContent = m.said;
    const b = document.createElement('b'); b.textContent = m.correct;
    const p = document.createElement('p'); p.textContent = m.why;
    const x = document.createElement('button'); x.textContent = 'Usuń'; x.className = 'link';
    x.onclick = () => { mistakes = mistakes.filter((q) => q !== m); store.set('mistakes', mistakes); drawMistakes(); };
    li.append(s, b, p, x); list.append(li);
  }
}
drawMistakes();
for (const [btn, dlg] of [['#open-set', '#set'], ['#open-mis', '#mis']]) $(btn).onclick = () => $(dlg).showModal();
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
$('#drill').onclick = () => {
  cfg.mode = 'drill'; $('#mode').value = 'drill'; store.set('cfg', cfg); $('#mis').close(); if (active) end(); begin();
};
setState('off');
window.__app = { audio, get state() { return state; }, get avatar() { return avatar; } };
