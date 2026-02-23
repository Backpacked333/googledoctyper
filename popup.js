/**
 * DocTyper — Popup Controller
 *
 * Manages UI state, communicates with the content script via
 * chrome.tabs.connect port for real-time progress updates.
 */

document.addEventListener('DOMContentLoaded', init);

function init() {
  // ── DOM refs ──
  const $ = (id) => document.getElementById(id);

  const textInput      = $('textInput');
  const charCount      = $('charCount');
  const speedSlider    = $('speedSlider');
  const speedValue     = $('speedValue');
  const humanToggle    = $('humanToggle');
  const startBtn       = $('startBtn');
  const startBtnText   = $('startBtnText');
  const pauseBtn       = $('pauseBtn');
  const pauseBtnText   = $('pauseBtnText');
  const stopBtn        = $('stopBtn');
  const progressSection = $('progressSection');
  const progressFill   = $('progressFill');
  const progressPercent = $('progressPercent');
  const progressDetail = $('progressDetail');
  const statusBadge    = $('statusBadge');
  const statusText     = $('statusText');
  const warningBanner  = $('warningBanner');
  const typingPreview  = $('typingPreview');
  const previewTyped   = $('previewTyped');
  const previewCursor  = $('previewCursor');
  const previewRemaining = $('previewRemaining');

  const pauseIconPause  = pauseBtn.querySelector('.icon-pause');
  const pauseIconResume = pauseBtn.querySelector('.icon-resume');

  // ── State ──
  let state = 'idle';   // idle | typing | paused | complete | error
  let port = null;
  let currentTabId = null;
  let fullText = '';

  // ── Restore saved preferences ──
  try {
    const saved = localStorage.getItem('doctyper_prefs');
    if (saved) {
      const prefs = JSON.parse(saved);
      if (prefs.speed) { speedSlider.value = prefs.speed; speedValue.textContent = prefs.speed; }
      if (typeof prefs.humanlike === 'boolean') humanToggle.checked = prefs.humanlike;
    }
  } catch (_) { /* ignore */ }

  // ── Check current tab ──
  async function checkTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return false;
      currentTabId = tab.id;
      const isGoogleDocs = tab.url && tab.url.includes('docs.google.com/document');
      if (!isGoogleDocs) {
        warningBanner.classList.add('visible');
      }
      return isGoogleDocs;
    } catch {
      return false;
    }
  }

  // ── UI Helpers ──
  function setStatus(newState, label) {
    state = newState;
    statusBadge.className = 'status-badge ' + newState;
    if (label) statusText.textContent = label;
  }

  function updateButtons() {
    switch (state) {
      case 'idle':
        startBtn.disabled = false;
        pauseBtn.disabled = true;
        stopBtn.disabled = true;
        startBtnText.textContent = 'Start Typing';
        textInput.disabled = false;
        speedSlider.disabled = false;
        humanToggle.disabled = false;
        setPauseMode('pause');
        break;

      case 'typing':
        startBtn.disabled = true;
        pauseBtn.disabled = false;
        stopBtn.disabled = false;
        textInput.disabled = true;
        speedSlider.disabled = true;
        humanToggle.disabled = true;
        setPauseMode('pause');
        progressSection.classList.add('visible');
        progressFill.classList.add('active');
        typingPreview.classList.add('visible');
        break;

      case 'paused':
        startBtn.disabled = true;
        pauseBtn.disabled = false;
        stopBtn.disabled = false;
        setPauseMode('resume');
        progressFill.classList.remove('active');
        break;

      case 'complete':
        startBtn.disabled = false;
        pauseBtn.disabled = true;
        stopBtn.disabled = true;
        startBtnText.textContent = 'Start Again';
        textInput.disabled = false;
        speedSlider.disabled = false;
        humanToggle.disabled = false;
        progressFill.classList.remove('active');
        typingPreview.classList.remove('visible');
        break;

      case 'error':
        startBtn.disabled = false;
        pauseBtn.disabled = true;
        stopBtn.disabled = true;
        textInput.disabled = false;
        speedSlider.disabled = false;
        humanToggle.disabled = false;
        progressFill.classList.remove('active');
        typingPreview.classList.remove('visible');
        break;
    }
  }

  function setPauseMode(mode) {
    if (mode === 'resume') {
      pauseIconPause.style.display = 'none';
      pauseIconResume.style.display = '';
      pauseBtnText.textContent = 'Resume';
    } else {
      pauseIconPause.style.display = '';
      pauseIconResume.style.display = 'none';
      pauseBtnText.textContent = 'Pause';
    }
  }

  function updateProgress(current, total) {
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    progressFill.style.width = pct + '%';
    progressPercent.textContent = pct + '%';
    progressDetail.textContent =
      current.toLocaleString() + ' / ' + total.toLocaleString() + ' characters';
  }

  function updatePreview(current) {
    if (!fullText) return;
    const windowBefore = 30;
    const windowAfter = 40;
    const start = Math.max(0, current - windowBefore);
    const end = Math.min(fullText.length, current + windowAfter);

    const prefix = start > 0 ? '\u2026' : '';
    const suffix = end < fullText.length ? '\u2026' : '';

    previewTyped.textContent     = prefix + fullText.slice(start, current);
    previewCursor.textContent    = fullText[current] || '';
    previewRemaining.textContent = fullText.slice(current + 1, end) + suffix;
  }

  // ── Content Script Communication ──
  async function ensureContentScript() {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: currentTabId },
        files: ['content.js'],
      });
    } catch (e) {
      // May already be injected — that's fine
    }
  }

  async function connectToTab() {
    if (!currentTabId) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) currentTabId = tab.id;
    }

    await ensureContentScript();

    port = chrome.tabs.connect(currentTabId, { name: 'doctyper' });

    port.onMessage.addListener((msg) => {
      switch (msg.type) {
        case 'progress':
          updateProgress(msg.current, msg.total);
          updatePreview(msg.current);
          break;

        case 'status':
          if (msg.status === 'typing') {
            setStatus('typing', 'Typing\u2026');
            updateButtons();
          } else if (msg.status === 'paused') {
            setStatus('paused', 'Paused');
            updateButtons();
          } else if (msg.status === 'complete') {
            setStatus('complete', 'Complete!');
            updateProgress(msg.total || fullText.length, msg.total || fullText.length);
            updateButtons();
          }
          break;

        case 'error':
          setStatus('error', msg.message || 'Error');
          updateButtons();
          break;
      }
    });

    port.onDisconnect.addListener(() => {
      port = null;
    });

    return port;
  }

  function savePrefs() {
    try {
      localStorage.setItem('doctyper_prefs', JSON.stringify({
        speed: parseInt(speedSlider.value),
        humanlike: humanToggle.checked,
      }));
    } catch (_) { /* ignore */ }
  }

  // ── Event Handlers ──
  textInput.addEventListener('input', () => {
    charCount.textContent = textInput.value.length.toLocaleString();
  });

  speedSlider.addEventListener('input', () => {
    speedValue.textContent = speedSlider.value;
  });

  speedSlider.addEventListener('change', savePrefs);
  humanToggle.addEventListener('change', savePrefs);

  // Start
  startBtn.addEventListener('click', async () => {
    const text = textInput.value;
    if (!text.length) {
      textInput.focus();
      return;
    }

    fullText = text;

    try {
      const p = await connectToTab();
      p.postMessage({
        action: 'start',
        text: text,
        speed: parseInt(speedSlider.value),
        humanlike: humanToggle.checked,
      });
      setStatus('typing', 'Typing\u2026');
      updateProgress(0, text.length);
      updatePreview(0);
      updateButtons();
    } catch (e) {
      setStatus('error', 'Failed to connect to tab');
      updateButtons();
    }
  });

  // Pause / Resume
  pauseBtn.addEventListener('click', () => {
    if (!port) return;

    if (state === 'typing') {
      port.postMessage({ action: 'pause' });
      setStatus('paused', 'Paused');
      updateButtons();
    } else if (state === 'paused') {
      port.postMessage({ action: 'resume' });
      setStatus('typing', 'Typing\u2026');
      updateButtons();
    }
  });

  // Stop
  stopBtn.addEventListener('click', () => {
    if (!port) return;
    port.postMessage({ action: 'stop' });
    setStatus('idle', 'Stopped');
    updateButtons();
    typingPreview.classList.remove('visible');
  });

  // ── Init ──
  checkTab();
  setStatus('ready', 'Ready');
  updateButtons();
}
