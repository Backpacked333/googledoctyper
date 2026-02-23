/**
 * DocTyper — Background Service Worker
 *
 * Minimal service worker for the extension lifecycle.
 * The main work happens in content.js (typing) and popup.js (UI).
 */

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    // Open a welcome/instructions page on first install (optional)
    // chrome.tabs.create({ url: 'https://docs.google.com' });
  }
});
