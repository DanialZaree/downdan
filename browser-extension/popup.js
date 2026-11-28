const statusEl = document.getElementById('status');
const toggleIntercept = document.getElementById('toggle-intercept');
const togglePopup = document.getElementById('toggle-popup');
const toggleFloating = document.getElementById('toggle-floating');
const toggleSelectionPill = document.getElementById('toggle-selection-pill');
const mediaListEl = document.getElementById('media-list');
const btnAllLinks = document.getElementById('btn-all-links');

chrome.storage.local.get(
  { autoIntercept: true, showPopup: true, floatingButton: true, selectionPill: true },
  (prefs) => {
    toggleIntercept.checked = Boolean(prefs.autoIntercept);
    togglePopup.checked = Boolean(prefs.showPopup);
    toggleFloating.checked = Boolean(prefs.floatingButton);
    toggleSelectionPill.checked = prefs.selectionPill !== false;
  },
);

toggleIntercept.addEventListener('change', () => {
  chrome.storage.local.set({ autoIntercept: toggleIntercept.checked });
});
togglePopup.addEventListener('change', () => {
  chrome.storage.local.set({ showPopup: togglePopup.checked });
});
toggleFloating.addEventListener('change', () => {
  chrome.storage.local.set({ floatingButton: toggleFloating.checked });
});
toggleSelectionPill.addEventListener('change', () => {
  chrome.storage.local.set({ selectionPill: toggleSelectionPill.checked });
});

fetch('http://127.0.0.1:17890/ping')
  .then((res) => {
    statusEl.textContent = res.ok ? 'Connected' : 'Offline';
    statusEl.className = `badge ${res.ok ? 'online' : 'offline'}`;
  })
  .catch(() => {
    statusEl.textContent = 'Offline';
    statusEl.className = 'badge offline';
  });

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const activeTab = tabs[0];
  if (!activeTab?.id) return;

  btnAllLinks?.addEventListener('click', () => {
    btnAllLinks.disabled = true;
    chrome.runtime.sendMessage(
      {
        type: 'OPEN_BATCH_FROM_TAB',
        tabId: activeTab.id,
        pageUrl: activeTab.url || '',
        pageTitle: activeTab.title || '',
        mode: 'all',
      },
      (resp) => {
        if (resp?.ok) {
          window.close();
        } else {
          btnAllLinks.disabled = false;
          btnAllLinks.textContent = resp?.error || 'No downloadable links found';
        }
      },
    );
  });

  chrome.runtime.sendMessage({ type: 'GET_TAB_MEDIA', tabId: activeTab.id }, (resp) => {
    const items = resp?.items || [];
    if (items.length === 0) return;

    mediaListEl.innerHTML = '';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'media-item';

      const kind = document.createElement('span');
      kind.className = 'media-kind';
      kind.textContent = item.type;

      const label = document.createElement('span');
      label.className = 'media-url';
      label.title = item.url;
      label.textContent = item.title || item.url.split('/').pop()?.split('?')[0] || item.url;

      const btn = document.createElement('button');
      btn.textContent = 'Download';
      btn.addEventListener('click', () => {
        if (togglePopup.checked) {
          chrome.runtime.sendMessage({
            type: 'OPEN_CAPTURE_POPUP',
            url: item.url,
            title: item.title || activeTab.title,
            referrer: item.referrer || activeTab.url,
            kind: item.type,
          });
          window.close();
        } else {
          btn.disabled = true;
          btn.textContent = 'Sent';
          chrome.runtime.sendMessage(
            {
              type: 'SEND_TO_DANDOWN',
              url: item.url,
              title: item.title || activeTab.title,
              referrer: item.referrer || activeTab.url,
            },
            (resp) => {
              if (!resp?.ok) {
                chrome.runtime.sendMessage({
                  type: 'OPEN_CAPTURE_POPUP',
                  url: item.url,
                  title: item.title || activeTab.title,
                  referrer: item.referrer || activeTab.url,
                  kind: item.type,
                });
                window.close();
              }
            },
          );
        }
      });

      row.append(kind, label, btn);
      mediaListEl.appendChild(row);
    }
  });
});
