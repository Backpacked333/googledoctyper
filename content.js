/**
 * DocTyper — Content Script (Google Docs Typing Engine)
 *
 * Injected into docs.google.com pages. Communicates with the popup
 * via a named port ("doctyper") for start/pause/resume/stop commands
 * and real-time progress reporting.
 *
 * Typing strategy:
 *   1. Locate the Google Docs hidden text-event-target iframe
 *   2. Focus its contenteditable element
 *   3. Use document.execCommand('insertText') for each character
 *   4. Dispatch proper KeyboardEvents for Enter/Tab
 *   5. Apply human-like timing variance when enabled
 */

(function () {
  // Guard against duplicate injection
  if (window.__docTyperLoaded) return;
  window.__docTyperLoaded = true;

  // ── Typing State ──
  let session = null;

  // ── Port Listener ──
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'doctyper') return;

    port.onMessage.addListener((msg) => {
      switch (msg.action) {
        case 'start':
          startSession(port, msg.text, msg.speed, msg.humanlike);
          break;

        case 'pause':
          if (session) session.paused = true;
          break;

        case 'resume':
          if (session) {
            session.paused = false;
            if (session._unpause) {
              session._unpause();
              session._unpause = null;
            }
          }
          break;

        case 'stop':
          cancelSession();
          break;
      }
    });

    port.onDisconnect.addListener(() => {
      // Popup closed — keep typing if in progress, but stop sending messages
      if (session) session.port = null;
    });
  });

  // ── Cancel any running session ──
  function cancelSession() {
    if (session) {
      session.active = false;
      session.paused = false;
      if (session._unpause) {
        session._unpause();
        session._unpause = null;
      }
    }
  }

  // ── Find Google Docs Input Target ──
  function findTarget() {
    // Method 1: Google Docs text-event-target iframe (most reliable)
    const iframe = document.querySelector('.docs-texteventtarget-iframe');
    if (iframe) {
      try {
        const doc = iframe.contentDocument || iframe.contentWindow.document;
        const el = doc.querySelector('[contenteditable="true"]');
        if (el) return { el, doc };
      } catch (_) {
        // Cross-origin — shouldn't happen on same-origin docs.google.com
      }
    }

    // Method 2: Any visible contenteditable (covers edge cases, other editors)
    const editables = document.querySelectorAll('[contenteditable="true"]');
    for (const el of editables) {
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        return { el, doc: el.ownerDocument };
      }
    }

    // Method 3: Focused textarea/input
    const active = document.activeElement;
    if (active && (active.tagName === 'TEXTAREA' ||
        (active.tagName === 'INPUT' && active.type === 'text'))) {
      return { el: active, doc: document, isInput: true };
    }

    return null;
  }

  // ── Type a Single Character ──
  function typeChar(target, char) {
    target.el.focus();

    if (target.isInput) {
      // For plain textarea/input elements
      const start = target.el.selectionStart;
      const end = target.el.selectionEnd;
      const val = target.el.value;
      target.el.value = val.slice(0, start) + char + val.slice(end);
      target.el.selectionStart = target.el.selectionEnd = start + 1;
      target.el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }

    if (char === '\n') {
      // Enter key — Google Docs handles this via keyboard events
      dispatchKey(target.el, 'Enter', 13);
    } else if (char === '\t') {
      dispatchKey(target.el, 'Tab', 9);
    } else {
      // Regular character — execCommand is the most reliable for Docs
      target.doc.execCommand('insertText', false, char);
    }
  }

  // ── Dispatch a Keyboard Event sequence ──
  function dispatchKey(el, key, keyCode) {
    const opts = {
      key,
      code: key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  // ── Human-like Delay Calculation ──
  function humanDelay(char, baseMs) {
    let d = baseMs;

    // Natural variance: ±35%
    d *= 0.65 + Math.random() * 0.7;

    // Sentence-ending punctuation — brief thinking pause
    if ('.!?'.includes(char)) {
      d += 180 + Math.random() * 350;
    }
    // Mid-sentence punctuation
    else if (',;:'.includes(char)) {
      d += 40 + Math.random() * 120;
    }
    // Word boundary
    else if (char === ' ') {
      d += 15 + Math.random() * 55;
    }
    // Paragraph break
    else if (char === '\n') {
      d += 250 + Math.random() * 500;
    }

    // Occasional micro-pause (simulates "thinking")
    if (Math.random() < 0.007) {
      d += 500 + Math.random() * 1000;
    }

    // Occasional burst — several chars faster (muscle memory on common words)
    if (Math.random() < 0.04) {
      d *= 0.35;
    }

    return Math.max(12, Math.round(d));
  }

  // ── Sleep utility ──
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ── Wait while paused ──
  function waitIfPaused() {
    if (!session || !session.paused) return Promise.resolve();
    return new Promise((resolve) => {
      session._unpause = resolve;
    });
  }

  // ── Send message safely (popup may have closed) ──
  function send(msg) {
    try {
      if (session && session.port) session.port.postMessage(msg);
    } catch (_) {
      // Port disconnected
      if (session) session.port = null;
    }
  }

  // ── Main Typing Session ──
  async function startSession(port, text, speed, humanlike) {
    cancelSession();

    session = {
      active: true,
      paused: false,
      port,
      _unpause: null,
    };

    const target = findTarget();
    if (!target) {
      send({
        type: 'error',
        message: 'Click inside your Google Doc first, then try again.',
      });
      session = null;
      return;
    }

    // Base delay: WPM → ms per character (average word = 5 chars)
    const baseMs = 60000 / (speed * 5);
    const total = text.length;

    send({ type: 'status', status: 'typing' });

    for (let i = 0; i < total; i++) {
      if (!session || !session.active) break;

      // Handle pause
      await waitIfPaused();
      if (!session || !session.active) break;

      const char = text[i];
      typeChar(target, char);

      // Progress (throttle to every char — it's lightweight over a port)
      send({ type: 'progress', current: i + 1, total });

      // Delay
      const delay = humanlike ? humanDelay(char, baseMs) : baseMs;
      await sleep(delay);
    }

    // Finished
    if (session && session.active) {
      send({ type: 'status', status: 'complete', total });
    }

    session = null;
  }
})();
