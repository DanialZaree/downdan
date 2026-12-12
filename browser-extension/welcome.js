const BRIDGE_PING_URL = 'http://127.0.0.1:17890/ping';
const statusPill = document.getElementById('status-pill');
const statusText = document.getElementById('status-text');
const checkBtn = document.getElementById('check-btn');

async function checkBridge() {
  try {
    const res = await fetch(BRIDGE_PING_URL, { cache: 'no-store' });
    if (res.ok) {
      statusPill.classList.add('online');
      statusText.textContent = 'Connected to danDown desktop app — you are all set!';
      return true;
    }
  } catch {
    // desktop app not running yet
  }
  statusPill.classList.remove('online');
  statusText.textContent = 'danDown desktop app not detected yet — download and open it below.';
  return false;
}

checkBtn?.addEventListener('click', () => {
  void checkBridge();
});

void checkBridge();
setInterval(() => {
  void checkBridge();
}, 3000);
